/**
 * P13.S5.2: a money column names its unit once in its header, «(ريال)», and its cells show bare figures. On a phone the
 * header is not drawn, so each figure keeps its unit there. Display only: the value is the column's own read.
 */
import type {DataColumn,DataRow} from '@/components/ui/standard/DataList';
import {Num} from '@/components/ui/standard/Num';
import {money,number} from '@/components/ui/standard/format';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {usePmText} from '../standardPm';

export function useSarColumns(){
 const {t,language}=usePmText(),phone=useNarrowScreen();
 return <T extends DataRow>(list:DataColumn<T>[]):DataColumn<T>[]=>list.map(column=>column.kind!=='money'?column:{...column,label:phone?column.label:`${column.label} (${t('ريال','SAR')})`,render:row=>{const raw=column.value?column.value(row):row[column.key];if(raw===null||raw===undefined||raw==='')return '—';const value=Number(raw)||0;return phone?<Num>{money(value,language)}</Num>:<Num>{number(value)}</Num>;}});
}
