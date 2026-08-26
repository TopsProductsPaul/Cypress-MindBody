describe('Locations CRUD (owner)', { tags: ['@smoke'] }, () => {
  const locationName = `Test Location ${Date.now()}`;

  beforeEach(() => {
    cy.loginAdmin('owner');
  });

  it('creates, edits, and deletes a location through the Admin UI', () => {
    cy.get('[data-cy="nav-locations"]').click();
    cy.location('pathname').should('eq', '/locations');

    cy.get('[data-cy="locations-new-link"]').click();
    cy.get('[data-cy="location-name-input"]').type(locationName);
    cy.get('[data-cy="location-address-input"]').type('10 Test Street, Brooklyn, NY');
    cy.get('[data-cy="location-description-input"]').type('A Cypress-managed location.');
    cy.get('[data-cy="location-save-button"]').click();

    cy.location('pathname').should('eq', '/locations');
    cy.contains('[data-cy="locations-row"]', locationName).should('contain.text', 'Active');

    cy.contains('[data-cy="locations-row"]', locationName).find('[data-cy="locations-edit-link"]').click();
    cy.get('[data-cy="location-name-input"]').clear().type(`${locationName} Updated`);
    cy.get('[data-cy="location-active-input"]').uncheck();
    cy.get('[data-cy="location-save-button"]').click();

    cy.contains('[data-cy="locations-row"]', `${locationName} Updated`).should('contain.text', 'Inactive');
    cy.contains('[data-cy="locations-row"]', `${locationName} Updated`).find('[data-cy="locations-edit-link"]').click();
    cy.get('[data-cy="location-delete-button"]').click();
    cy.get('[data-cy="location-delete-confirm-button"]').click();

    cy.location('pathname').should('eq', '/locations');
    cy.get('[data-cy="locations-table"]').should('not.contain.text', locationName);
  });
});

describe('Locations — permissions', { tags: ['@smoke'] }, () => {
  it('does not show the locations navigation to staff', () => {
    cy.loginAdmin('staff');
    cy.get('[data-cy="nav-locations"]').should('not.exist');
  });
});
