/**
 * P13.S5.2: a money column names its unit once in its header, «(ر.س)», and its cells show bare figures. On a phone the
 * header is not drawn, so each figure keeps its unit there. Display only: the value is the column's own read; a column's own render is kept, and a value that is not a number shows «—».
 */
import type {DataColumn,DataRow} from '@/components/ui/standard/DataList';
import {Num} from '@/components/ui/standard/Num';
import {amountOnly,money} from '@/components/ui/standard/format';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {usePmText} from '../standardPm';

export function useSarColumns(){
 const {t,language}=usePmText(),phone=useNarrowScreen();
 return <T extends DataRow>(list:DataColumn<T>[]):DataColumn<T>[]=>list.map(column=>column.kind!=='money'?column:{...column,label:phone?column.label:`${column.label} (${t('ر.س','SAR')})`,render:column.render??(row=>{const raw=column.value?column.value(row):row[column.key];const value=Number(raw);if(raw===null||raw===undefined||raw===''||!Number.isFinite(value))return '—';return phone?<Num>{money(value,language)}</Num>:<Num>{amountOnly(value)}</Num>;})});
}
