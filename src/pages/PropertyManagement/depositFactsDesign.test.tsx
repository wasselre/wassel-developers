import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {DepositFacts} from './DepositFacts';
describe('original deduction JSON preserves submitted numeric text',()=>{
 it('PM-DEPOSIT-STORED-NUMERIC-TEXT-1 displays the amount validated by SQL even when the stored JSON retains Arabic digits and grouping',()=>{
  const html=renderToStaticMarkup(<DepositFacts row={{id:'synthetic-settlement',lease:'SYNTHETIC lease',unit:'SYNTHETIC unit',status:'proposed',held:'2000.00',refund:'765.50',deductions:[{reason:'SYNTHETIC deduction',amount:'١,٢٣٤٫٥٠',evidence:['synthetic-file']}]}}/>);
  expect(html).toContain('1,234.50');expect(html).toContain('765.50');
 });
});
