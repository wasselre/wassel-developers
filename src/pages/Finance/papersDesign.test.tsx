import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it,vi} from 'vitest';
import {FilesChecklist} from '@/components/ui/standard/FilesChecklist';
vi.mock('@/stores/appStore',()=>({useAppStore:(select:(value:{language:string})=>unknown)=>select({language:'en'})}));
describe('Finance papers on the shared checklist',()=>{
 it('retains required-paper states while each existing uploader owns its one control',()=>{
  const html=renderToStaticMarkup(<FilesChecklist title="Required papers" items={[{key:'bill',label:'Bill as received',state:'uploaded'},{key:'order',label:'Purchase order',state:'missing'}]} renderPaper={paper=><button type="button">{`Choose ${paper.label}`}</button>}/>);
  expect(html).toContain('1 of 2 missing');expect(html).toContain('Uploaded');expect(html).toContain('Missing');expect(html).toContain('Choose Bill as received');expect(html).toContain('Choose Purchase order');expect(html.match(/<button/g)).toHaveLength(2);expect(html).not.toContain('type="file"');
 });
});
