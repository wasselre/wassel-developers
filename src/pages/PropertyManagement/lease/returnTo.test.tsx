import {act,create} from 'react-test-renderer';
import {MemoryRouter,Route,Routes,useLocation} from 'react-router-dom';
import {describe,expect,it,vi} from 'vitest';
import {returnAddress,useReturnClose,useReturnHref} from './returnTo';

describe('returnAddress', () => {
 it('reads state.from, then ?returnTo=, and only this app\'s own paths', () => {
  expect(returnAddress('',{from:'/property-management/properties?x=1'})).toBe('/property-management/properties?x=1');
  expect(returnAddress('?returnTo=%2Fproperty-management%2Fleasing',null)).toBe('/property-management/leasing');
  expect(returnAddress('',{from:'https://evil.example'})).toBeNull();
  expect(returnAddress('',{from:'//evil.example'})).toBeNull();
  expect(returnAddress('',null)).toBeNull();
 });
});

function Closer({fallback}:{fallback:()=>void}){const close=useReturnClose(fallback);return <button onClick={close}>close</button>;}
function Where(){const l=useLocation();return <p>{l.pathname+l.search}</p>;}
const render=(entry:{pathname:string;search?:string;state?:unknown},fallback:()=>void)=>{
 let tree!:ReturnType<typeof create>;
 act(()=>{tree=create(<MemoryRouter initialEntries={[entry]}><Routes><Route path="*" element={<><Closer fallback={fallback}/><Where/></>}/></Routes></MemoryRouter>);});
 return tree;
};
const where=(tree:ReturnType<typeof create>)=>String(tree.root.findByType('p').children[0]);

describe('useReturnClose', () => {
 it('keeps today\'s close when no return address was passed', () => {
  const fallback=vi.fn(),tree=render({pathname:'/property-management/people',search:'?pm-people-x-record=p1'},fallback);
  act(()=>{tree.root.findByType('button').props.onClick();});
  expect(fallback).toHaveBeenCalledTimes(1);
 });
 it('returns to the record it came from instead of the list', () => {
  const fallback=vi.fn(),tree=render({pathname:'/property-management/people',search:'?pm-people-x-record=p1&pm-people-x-role=tenant',state:{from:'/property-management/properties?pm-properties-x-building=b1'}},fallback);
  act(()=>{tree.root.findByType('button').props.onClick();});
  expect(fallback).not.toHaveBeenCalled();
  expect(where(tree)).toBe('/property-management/properties?pm-properties-x-building=b1');
 });
});

describe('useReturnHref', () => {
 it('adds this page as the list link\'s return address', () => {
  let href='';
  function Link(){href=useReturnHref()('/property-management/leasing?pm-leasing-x-record=l1');return null;}
  act(()=>{create(<MemoryRouter initialEntries={['/property-management/people?pm-people-x-record=p1']}><Link/></MemoryRouter>);});
  const url=new URL(href,'https://x.test');
  expect(url.searchParams.get('pm-leasing-x-record')).toBe('l1');
  expect(url.searchParams.get('returnTo')).toBe('/property-management/people?pm-people-x-record=p1');
 });
});
