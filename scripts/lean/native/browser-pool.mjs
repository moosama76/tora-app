/** Lazy, crash-recovering Playwright Chromium manager for local authoring/QA. */
import {cpus} from 'node:os';
import process from 'node:process';
import {setTimeout,clearTimeout} from 'node:timers';

const IDLE_MS=5*60*1000;
let browser=null,launching=null,idleTimer=null;

export function defaultQaConcurrency(){
 const override=process.env.TORA_QA_CONCURRENCY;
 if(override!==undefined){
  if(!/^[1-9][0-9]*$/.test(override))throw Error('E_QA_CONCURRENCY');
  const value=Number(override);
  if(!Number.isSafeInteger(value))throw Error('E_QA_CONCURRENCY');
  return value;
 }
 return Math.min(4,Math.max(1,cpus().length-1));
}

function scheduleIdleClose(){
 if(idleTimer)clearTimeout(idleTimer);
 idleTimer=setTimeout(()=>{void closeSharedBrowser();},IDLE_MS);
 idleTimer.unref?.();
}

export async function getSharedBrowser(launcher){
 if(browser?.isConnected?.()){
  scheduleIdleClose();
  return browser;
 }
 browser=null;
 if(!launching){
  launching=(async()=>{
   const launch=launcher??(async()=>{
    const {chromium}=await import('playwright');
    return chromium.launch({headless:true});
   });
   const instance=await launch();
   instance.on?.('disconnected',()=>{if(browser===instance)browser=null;});
   browser=instance;
   scheduleIdleClose();
   return instance;
  })().finally(()=>{launching=null;});
 }
 return launching;
}

export async function closeSharedBrowser(){
 if(idleTimer){clearTimeout(idleTimer);idleTimer=null;}
 const pending=launching,current=browser;
 browser=null;
 if(pending){
  try{const launched=await pending;if(launched&&launched!==current)await launched.close?.();}catch{/* ignore */}
 }
 if(current){
  await current.close?.().catch(()=>{});
 }
}

function isDisconnectFailure(instance,error){
 if(instance?.isConnected?.()===false)return true;
 return /(?:browser|context|target|connection).*(?:disconnect|closed)|(?:disconnect|closed).*(?:browser|context|target|connection)/i.test(error?.message??'');
}

export async function withBrowserContext(run,{launcher,contextOptions}={}){
 let recovered=false;
 while(true){
  const instance=await getSharedBrowser(launcher);let context;
  try{
   context=await instance.newContext(contextOptions);
   return await run(context,instance);
  }catch(error){
   if(recovered||!isDisconnectFailure(instance,error))throw error;
   recovered=true;
  }finally{
   if(context)await context.close?.().catch(()=>{});
  }
 }
}
