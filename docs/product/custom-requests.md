# Custom customer requests

Use the cheapest general product answer first. A customer request must not create company-specific runtime code.

## Cheapest-first options

1. **A setting in that company.** Use stages, templates, menus, labels, roles or fields. This needs no new code.
2. **A switch as a module with an entitlement.** Build the feature once, off by default, and let Wassel entitle it
   for the customer who asked. It can carry a price and remains available to every customer.
3. **The customer's own connection as a general option.** Build a reusable connection, such as an accounting-system
   connection, with the normal capability review and switch. Turn it on only for that customer.

**Never make a copy of code for one customer.** Copies drift and make every later release harder.

Every custom switch needs a permission, an owner, a guarding test and a review date. Record the person who asked
by role only, never by personal or company name.

**A switch nobody uses for six months is proposed for removal, with the owner's yes.**

## Register

| Date | Request | Asked by (role) | Module/switch | Owner | Test | Review date | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |

No requests have been registered.
