/** Seed modules in the order they run; `remove` runs them in reverse. */
import inventory from './inventory.mjs';
import sales from './sales.mjs';
import brokers from './brokers.mjs';
import marketing from './marketing.mjs';
import website from './website.mjs';
import property from './property.mjs';
import procurement from './procurement.mjs';
import finance from './finance.mjs';
import legal from './legal.mjs';
import hr from './hr.mjs';

export const MODULES = [inventory, sales, brokers, marketing, website, property, procurement, finance, legal, hr]
  .sort((a, b) => a.order - b.order);
