import { requireOptionalNativeModule } from 'expo-modules-core';
export type Status={notifications:boolean;exact:boolean;enabled:boolean;snoozeUntil:number};
export type OcrInfo={engine:string;variant:string;license:string;offline:boolean;telemetry:boolean};
export type NanoStatus={status:'unavailable'|'downloadable'|'downloading'|'available';enabled:boolean;model:string;downloadedBytes:number;totalBytes:number;error?:string};
export type ClassNowNative={
  loadSchedule():string;
  status():string;
  getTheme():string;
  setTheme(theme:string):Promise<void>;
  saveSchedule(json:string):Promise<void>;
  clearSchedule():Promise<void>;
  refresh():Promise<void>;
  setEnabled(value:boolean):Promise<void>;
  snooze():Promise<void>;
  scan(uri:string):Promise<string>;
  readCell(uri:string,left:number,top:number,right:number,bottom:number):Promise<string>;
  nanoStatus():Promise<string>;
  setNanoEnabled(enabled:boolean):Promise<void>;
  downloadNano():Promise<string>;
  scanNano(uri:string,fallbackMonday:string):Promise<string>;
  ocrInfo():string;
  loadDictionary():string;
  saveDictionary(json:string):Promise<void>;
  openExactAlarmSettings():void;
  openNotificationSettings():void;
};
const native=requireOptionalNativeModule<ClassNowNative>('ClassNow');
export function engine():ClassNowNative{if(!native)throw Error('ClassNow needs its Android development build, not Expo Go. Run npm run android.');return native;}
export const nativeReady=!!native;
