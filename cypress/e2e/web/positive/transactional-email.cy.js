/**
 * Phase 1 transactional email — positive paths.
 * Asserts the API's capturing sender (/dev/emails) received the right tags after
 * public book / cancel / waitlist flows. UI still drives the happy path.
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

const waitForEmail = (request, predicate, attempts = 20) => {
  const tryOnce = (left) => getEmails(request).then((emails) => {
    const hit = emails.find(predicate);
    if (hit) return hit;
    if (left <= 1) {
      throw new Error(`Email not found. Saw: ${JSON.stringify(emails.map((e) => ({ tag: e.tag, to: e.to })))}`);
    }
    return cy.wait(100).then(() => tryOnce(left - 1));
  });
  return tryOnce(attempts);
};

const createService = (request, { capacity = 8, waitlistMode = 1, name = 'Email Pos Service' } = {}) => (
  request('POST', '/services', {
    Name: `${name} ${Date.now()}`.slice(0, 40),
    Type: 0,
    DurationMinutes: 60,
    Capacity: capacity,
    CreditCost: 1,
    BufferBeforeMinutes: 0,
    BufferAfterMinutes: 0,
    BookingOpensDaysBefore: 30,
    BookingClosesMinutesBefore: 0,
    CancellationWindowHours: 0,
    WaitlistMode: waitlistMode,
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

describe('Transactional email — positive', { tags: ['@email'] }, () => {
  let request;

  before(() => {
    ownerLogin().then((token) => {
      request = apiRequest(token);
    });
  });

  beforeEach(() => {
    clearEmails(request);
  });

  it('sends booking-confirmed after a successful guest book', () => {
    const email = `pos-confirm-${Date.now()}@example.com`;
    const startsAt = '2032-03-01T15:00:00.000Z';

    createService(request).then((serviceId) => {
      createSession(request, serviceId, startsAt).then((session) => {
        cy.visitWeb(`/book/${session.id}`);
        cy.get('[data-cy="book-name-input"]').type('Email Confirm Guest');
        cy.get('[data-cy="book-email-input"]').type(email);
        cy.get('[data-cy="book-submit-button"]').click();
        cy.get('[data-cy="book-confirmation"]').should('be.visible');

        waitForEmail(request, (m) => m.tag === 'booking-confirmed' && m.to.toLowerCase() === email)
          .then((msg) => {
            expect(msg.subject).to.match(/booked/i);
            expect(msg.textBody).to.match(/Email Confirm Guest/);
            expect(msg.idempotencyKey).to.match(/^booking-confirmed\//);
          });
      });
    });
  });

  it('sends booking-cancelled after guest cancels from my-bookings', () => {
    const email = `pos-cancel-${Date.now()}@example.com`;
    const startsAt = '2032-03-02T15:00:00.000Z';

    createService(request).then((serviceId) => {
      createSession(request, serviceId, startsAt).then((session) => {
        cy.visitWeb(`/book/${session.id}`);
        cy.get('[data-cy="book-name-input"]').type('Email Cancel Guest');
        cy.get('[data-cy="book-email-input"]').type(email);
        cy.get('[data-cy="book-submit-button"]').click();
        cy.get('[data-cy="book-confirmation"]').should('be.visible');

        clearEmails(request);

        cy.visitWeb('/my-bookings');
        cy.get('[data-cy="my-bookings-email-input"]').type(email);
        cy.get('[data-cy="my-bookings-lookup-button"]').click();
        cy.get('[data-cy="my-bookings-cancel-button"]').click();
        cy.get('[data-cy="my-bookings-empty"]').should('be.visible');

        waitForEmail(request, (m) => m.tag === 'booking-cancelled' && m.to.toLowerCase() === email);
      });
    });
  });

  it('sends waitlist-joined then waitlist-promoted when a spot opens', () => {
    const fillerEmail = `pos-filler-${Date.now()}@example.com`;
    const waiterEmail = `pos-waiter-${Date.now()}@example.com`;
    const startsAt = '2032-03-03T16:00:00.000Z';

    createService(request, { capacity: 1, waitlistMode: 1, name: 'Email WL Service' }).then((serviceId) => {
      createSession(request, serviceId, startsAt, 1).then((session) => {
        // Fill capacity via API
        request('POST', '/public/bookings', {
          sessionId: session.id,
          name: 'Filler',
          email: fillerEmail,
        }).its('status').should('eq', 201);

        clearEmails(request);

        cy.visitWeb(`/book/${session.id}`);
        cy.get('[data-cy="book-full-notice"]').should('be.visible');
        cy.get('[data-cy="book-name-input"]').type('Waiter Guest');
        cy.get('[data-cy="book-email-input"]').type(waiterEmail);
        cy.get('[data-cy="book-submit-button"]').should('contain.text', 'Join waitlist').click();
        cy.get('[data-cy="book-confirmation"]').should('contain.text', 'waitlist');

        waitForEmail(request, (m) => m.tag === 'waitlist-joined' && m.to.toLowerCase() === waiterEmail);

        clearEmails(request);

        // Cancel filler → promote waiter
        request('GET', `/public/my-bookings?email=${encodeURIComponent(fillerEmail)}`).then((listRes) => {
          expect(listRes.status).to.eq(200);
          expect(listRes.body).to.have.length(1);
          const bookingId = listRes.body[0].id;
          request('DELETE', `/public/bookings/${bookingId}?email=${encodeURIComponent(fillerEmail)}`)
            .its('status').should('eq', 204);

          waitForEmail(request, (m) => m.tag === 'waitlist-promoted' && m.to.toLowerCase() === waiterEmail);
          waitForEmail(request, (m) => m.tag === 'booking-cancelled' && m.to.toLowerCase() === fillerEmail);
        });
      });
    });
  });
});
