/* global CanvasRenderingContext2D, ToraNative, document, performance */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {chromium} from 'playwright';
import {hash,runtimeBundle} from '../../scripts/lean/native/compiler.mjs';
import {applyOperations,emptyProject} from '../../scripts/lean/native/document.mjs';

test('embedded WOFF2 fonts load without blob URLs and style real runtime text',async t=>{
 const bytes=await readFile('fixtures/native/roboto-latin.woff2'),data=bytes.toString('base64');
 const project=applyOperations(emptyProject({id:'runtime-font',name:'Runtime font'}),[
  {kind:'registerAsset',asset:{id:'brand-font',hash:hash(bytes),mime:'font/woff2',bytes:bytes.length,rights:'Roboto Project Authors; SIL OFL 1.1; fixtures/native/roboto-OFL.txt'}},
  {kind:'createComponent',component:{id:'brand-copy',contract:'native.text.v1',parameters:{text:'Tora brand',fontSize:48,fontFamily:'sans-serif',fontWeight:'700',width:300,height:100},assetSlots:[{slotId:'font',assetId:'brand-font'}]}},
  {kind:'createComponent',component:{id:'brand-cta',contract:'native.button.v1',parameters:{width:300,height:100},assetSlots:[{slotId:'font',assetId:'brand-font'}]}},
  {kind:'createComponent',component:{id:'cta-copy',contract:'native.text.v1',parentId:'brand-cta',parameters:{text:'Install',fontSize:32,fontFamily:'sans-serif',fontWeight:'700',width:300,height:100}}},
 ]).project;
 project.assets[0].data=data;
 const browser=await chromium.launch({headless:true});
 t.after(()=>browser.close());
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.setContent('<canvas width="390" height="700"></canvas><script>'+await runtimeBundle()+'</script>');
 await page.evaluate(project=>{
  globalThis.runtimeFonts=new Set();
  const original=CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText=function(...args){globalThis.runtimeFonts.add(args[0]+'::'+this.font);return original.apply(this,args);};
  globalThis.runtime=ToraNative.mountNative(project,document.querySelector('canvas'));
 },project);
 await page.waitForFunction(()=>document.fonts.check('700 48px "tora-font-brand-font"'),undefined,{timeout:2000});
 const result=await page.evaluate(()=>({fonts:[...globalThis.runtimeFonts],blobUrls:performance.getEntriesByType('resource').filter(entry=>entry.name.startsWith('blob:')).length}));
 await page.evaluate(()=>globalThis.runtime.destroy());
 assert.deepEqual(errors,[]);
 assert.ok(result.fonts.some(font=>font.startsWith('Tora brand::')&&font.includes('tora-font-brand-font')),JSON.stringify(result));
 assert.ok(result.fonts.some(font=>font.startsWith('Install::')&&font.includes('tora-font-brand-font')),JSON.stringify(result));
 assert.equal(result.blobUrls,0);
});
