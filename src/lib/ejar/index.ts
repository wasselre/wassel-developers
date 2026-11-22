/**
 * Ejar (ECRS) connector. Built to NHC's UAT documents v2.25 against a fake Ejar; not yet
 * run against Ejar's sandbox. Points the documents leave open are marked "assumed" or
 * "inferred" where they are used. See docs/ejar-connector.md.
 */
export { EjarClient, type DeedType, type DeedOwnerInput } from './client';
export { EjarTransport, type EjarConnection, type EjarAuth } from './transport';
export { EjarError, ACTIVATION_ERRORS, type EjarFailureKind } from './errors';
export { OPERATIONS, operationUrl, type OperationName } from './operations';
export * from './types';
export * as ejarValidators from './validators';
export { TechHubClient, checkRentalScoreRequest, rentalScoreState, type RentalScoreRequestInput, type RentalScoreStatus, type RentalScoreReport, type TechHubOptions } from './techhub';
