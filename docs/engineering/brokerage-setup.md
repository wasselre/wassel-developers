# Configure brokerage inventory

Use Projects & Inventory for partner observations and company-owned stock in the same company. A company can use either section or both. The Partner inventory section uses its own permissions, so existing staff roles keep their current access until an owner grants it.

## Set up the roles

1. In Settings, open the Inventory workspace and its Roles section.
2. For brokerage readers, enable the existing project view permission and **View partner inventory**. Readers can see observations and prepare conditional draft quotes.
3. For catalog staff, also enable **Record partner inventory observations**. Give own-stock transaction permissions separately to staff who need them.
4. Assign these roles only to staff who should have access. Partner source references are visible to every partner inventory reader. Use internal catalog references and keep credentials and private contact details out of the observation.

## Record and compare two suppliers

In Projects & Inventory, open **Partner inventory**. Record a supplier name and a stable internal supplier code, such as `supplier-a`. Keep that pair for subsequent observations. Use the same project and unit codes the supplier reports. Another supplier can use those same project and unit codes with its own supplier code.

Enter the source reference and the time the information was observed in Riyadh, along with reported availability and any price. A blank price stays unknown. Retrying the same facts leaves one observation. An older or conflicting observation is refused. A draft quote includes the observation time and requires supplier confirmation.

Partner observations live outside company-owned commercial inventory. Their references cannot be used to place an owned-stock hold, reservation or sale. Existing customer-facing projections continue to read their existing stock source.

## Verify in isolation

Run `node scripts/test-partner-inventory-database.mjs` with the repository dependencies installed. It uses PGlite with synthetic roles and inventory. It checks colliding codes across two suppliers, role access, supplier-code conflicts, stale writes, replay and the own-stock boundary.
