/**
 * Phase 1 transactional email — negative paths.
 * Failed bookings must not emit confirmation mail; wrong-email cancel must not
 * emit cancel mail for the real owner.
 */
const ownerLogin = () => (
  cy.request('POST', `${Cypress.env('apiBaseUrl')}/auth/login`, {
    Email: Cypress.env('loginCredentials').owner.email,
    Password: Cypress.env('loginCredentials').owner.password,
  }).then((res) => res.body.token)
);

const apiRequest = (token) => (method, path, body) => (
  cy.request({
    method,
    url: `${Cypress.env('apiBaseUrl')}${path}`,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    body,
    failOnStatusCode: false,
  })
);

const clearEmails = (request) => request('DELETE', '/dev/emails').its('status').should('eq', 204);

const getEmails = (request) => (
  request('GET', '/dev/emails').then((res) => {
    expect(res.status).to.eq(200);
    return res.body;
  })
);

const createService = (request) => (
  request('POST', '/services', {
    Name: `Email Neg Service ${Date.now()}`.slice(0, 40),
    Type: 0,
    DurationMinutes: 60,
    Capacity: 2,
    CreditCost: 1,
    BufferBeforeMinutes: 0,
    BufferAfterMinutes: 0,
    BookingOpensDaysBefore: 30,
    BookingClosesMinutesBefore: 0,
    CancellationWindowHours: 0,
    WaitlistMode: 1,
    IsActive: true,
  }).then((res) => {
    expect(res.status).to.eq(201);
    return res.body.id;
  })
);

const createSession = (request, serviceId, startsAt, capacityOverride = 0) => (
  request('POST', '/schedule/sessions', {
    serviceId,
    resourceId: null,
    primaryStaffMembershipId: null,
    startsAt,
    endsAt: new Date(new Date(startsAt).getTime() + 60 * 60 * 1000).toISOString(),
    capacityOverride,
    isPublished: true,
    recurrenceRule: null,
    seriesId: null,
  }).then((res) => {
    expect(res.status).to.eq(201);
    return res.body;
  })
);

describe('Transactional email — negative', { tags: ['@email'] }, () => {
  let request;

  before(() => {
    ownerLogin().then((token) => {
      request = apiRequest(token);
    });
  });

  beforeEach(() => {
    clearEmails(request);
  });

  it('does not send booking-confirmed when the booking form is empty', () => {
    const startsAt = '2032-04-01T12:00:00.000Z';

    createService(request).then((serviceId) => {
      createSession(request, serviceId, startsAt).then((session) => {
        cy.visitWeb(`/book/${session.id}`);
        cy.get('[data-cy="book-submit-button"]').click();
        cy.get('[data-cy="book-confirmation"]').should('not.exist');

        cy.wait(300);
        getEmails(request).then((emails) => {
          expect(emails.filter((m) => m.tag === 'booking-confirmed')).to.have.length(0);
        });
      });
    });
  });

  it('does not send booking-confirmed when API rejects invalid guest payload', () => {
    const startsAt = '2032-04-02T12:00:00.000Z';

    createService(request).then((serviceId) => {
      createSession(request, serviceId, startsAt).then((session) => {
        request('POST', '/public/bookings', {
          sessionId: session.id,
          name: '',
          email: 'not-an-email',
        }).its('status').should('eq', 400);

        getEmails(request).then((emails) => {
          expect(emails.filter((m) => m.tag === 'booking-confirmed')).to.have.length(0);
          expect(emails.filter((m) => m.tag === 'waitlist-joined')).to.have.length(0);
        });
      });
    });
  });

  it('does not send booking-cancelled when cancel uses the wrong email', () => {
    const ownerEmail = `neg-owner-${Date.now()}@example.com`;
    const attackerEmail = `neg-attacker-${Date.now()}@example.com`;
    const startsAt = '2032-04-03T13:00:00.000Z';

    createService(request).then((serviceId) => {
      createSession(request, serviceId, startsAt).then((session) => {
        request('POST', '/public/bookings', {
          sessionId: session.id,
          name: 'Real Guest',
          email: ownerEmail,
        }).then((bookRes) => {
          expect(bookRes.status).to.eq(201);
          const bookingId = bookRes.body.id;

          clearEmails(request);

          request('DELETE', `/public/bookings/${bookingId}?email=${encodeURIComponent(attackerEmail)}`)
            .its('status').should('eq', 404);

          cy.wait(200);
          getEmails(request).then((emails) => {
            expect(emails.filter((m) => m.tag === 'booking-cancelled')).to.have.length(0);
          });

          // Booking still exists for the real owner
          request('GET', `/public/my-bookings?email=${encodeURIComponent(ownerEmail)}`).then((list) => {
            expect(list.body.some((b) => b.id === bookingId)).to.eq(true);
          });
        });
      });
    });
  });

  it('does not send booking-confirmed when session is already full (book rejected)', () => {
    const startsAt = '2032-04-04T14:00:00.000Z';

    createService(request).then((serviceId) => {
      createSession(request, serviceId, startsAt, 1).then((session) => {
        request('POST', '/public/bookings', {
          sessionId: session.id,
          name: 'Filler',
          email: `neg-full-filler-${Date.now()}@example.com`,
        }).its('status').should('eq', 201);

        clearEmails(request);

        request('POST', '/public/bookings', {
          sessionId: session.id,
          name: 'Too Late',
          email: `neg-full-late-${Date.now()}@example.com`,
        }).its('status').should('eq', 400);

        getEmails(request).then((emails) => {
          expect(emails.filter((m) => m.tag === 'booking-confirmed')).to.have.length(0);
        });
      });
    });
  });
});
