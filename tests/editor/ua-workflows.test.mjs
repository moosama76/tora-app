/* global fetch,URL,document,Node */

import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright';
import {startEditor} from '../../scripts/serve-editor.mjs';
import {budgetPresentation,variantTextDeltas} from '../../scripts/lean/editor/review-editor.js';

test('budget presentation distinguishes estimates and measured package size',()=>{
 assert.deepEqual(budgetPresentation({measurement:'estimated',status:'ok',totalBytes:120000,targetLimitBytes:5000000}),{
  label:'Estimated · 117.2 KB / 4.8 MB',description:'Estimated export size: 117.2 KB of 4.8 MB, within the target limit.',
 });
 assert.equal(budgetPresentation({measurement:'measured',status:'over',totalBytes:2000000,targetLimitBytes:1000000}).label,'Measured · 1.9 MB / 976.6 KB');
});

test('variant delta rows include text and action text overrides',()=>{
 assert.deepEqual(variantTextDeltas({texts:{headline:{text:'PLAY',fontSize:32}},actionTexts:{'cta:0':'INSTALL'}}),[
  {kind:'Text',id:'headline',text:'PLAY',detail:'{"fontSize":32}'},
  {kind:'Action text',id:'cta:0',text:'INSTALL',detail:''},
 ]);
});

test('review editor wires UA budget variants and nonblocking matrix exceptions',async t=>{
 const root=await mkdtemp(resolve('reports/ua-workflows-'));
 let editor,browser;
 t.after(async()=>{
  await browser?.close();
  await editor?.close();
  await rm(root,{recursive:true,force:true});
 });
 editor=await startEditor({port:0,workspaceRoot:root,storeRoot:'reports/store'});
 const created=await fetch(editor.url+'/api/projects',{method:'POST',headers:{Origin:editor.url,'Content-Type':'application/json'},body:JSON.stringify({id:'ua-workflows',name:'UA workflows'})});
 assert.equal(created.status,201);
 const base=(await (await fetch(editor.url+'/api/projects/ua-workflows')).json()).project;
 browser=await chromium.launch({headless:true});
 const page=await browser.newPage({viewport:{width:1360,height:900}});
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 const variant={id:'short-hook',label:'Short hook',preset:'locale',language:'en-US',texts:{headline:{text:'PLAY NOW',fontSize:32}},actionTexts:{'cta:0':'INSTALL'}};
 let store;
 let releaseBudget;
 let holdFitBudget=false;
 let matrixBody;
 let matrixPolls=0;
 const jobId='00000000-0000-4000-8000-000000000001';

 await page.route('**/api/projects/ua-workflows/review',async route=>{
  if(route.request().method()!=='GET')return route.continue();
  const response=await route.fetch(),json=await response.json();
  if(store)json.variants=store;
  return route.fulfill({response,json});
 });
 await page.route('**/api/projects/ua-workflows/budget?*',async route=>{
  const url=new URL(route.request().url()),target=url.searchParams.get('target'),fit=url.searchParams.get('fit')==='true';
  if(holdFitBudget&&fit&&target==='unity-ads-ua-playable'){
   holdFitBudget=false;
   await new Promise(resolve=>{releaseBudget=resolve;});
  }
  const totalBytes=target==='applovin-growth-playable'?92160:fit?143360:122880;
  return route.fulfill({json:{measurement:fit?'measured':'estimated',status:'ok',totalBytes,targetLimitBytes:5000000,images2dBytes:40000,models3dBytes:10000,audioBytes:20000,topAssets:[{id:'hero.png',rawBytes:40000},{id:'win.wav',rawBytes:20000}],unusedAssetCount:2}});
 });
 await page.route('**/api/projects/ua-workflows/variants?*',async route=>{
  if(route.request().method()==='GET'&&new URL(route.request().url()).searchParams.has('variant'))return route.fulfill({json:{project:base,variant}});
  return route.continue();
 });
 await page.route('**/api/projects/ua-workflows/variants',async route=>{
  if(route.request().method()!=='POST')return route.continue();
  const body=route.request().postDataJSON();
  assert.equal(body.action,'preset');
  assert.equal(body.expectedVariantRevision,0);
  store={format:'tora-variants-1',revision:1,variants:[variant],hash:'sha256:test',diagnostics:[]};
  return route.fulfill({status:201,json:{...store,variant}});
 });
 const matrixRoute=async route=>{
  const request=route.request(),url=new URL(request.url());
  if(request.method()==='POST'){
   matrixBody=request.postDataJSON();
   return route.fulfill({status:202,json:{jobId,status:'RUNNING'}});
  }
  assert.ok(url.pathname.endsWith('/'+jobId));
  matrixPolls++;
  if(matrixPolls===1)return route.fulfill({json:{jobId,status:'RUNNING',progress:[{status:'started',variantId:variant.id,target:'unity-ads-ua-playable'},{status:'started',variantId:variant.id,target:'applovin-growth-playable'}]}});
  return route.fulfill({json:{jobId,status:'FAILED',progress:[],outputDir:'/workspace/exports/matrix',exports:[{variantId:variant.id,target:'unity-ads-ua-playable',output:'/workspace/exports/matrix/unity.html'}],failures:[{variantId:variant.id,target:'applovin-growth-playable',error:'E_UPLOAD_SIZE',blockers:[{message:'Reduce the package size.'}]}]}});
 };
 await page.route('**/api/projects/ua-workflows/export-matrix',matrixRoute);
 await page.route('**/api/projects/ua-workflows/export-matrix/*',matrixRoute);

 await page.goto(editor.url+'/?project=ua-workflows');
 await page.locator('#review-variant-add').waitFor();
 assert.equal(await page.locator('#review-variant-strip button').count(),1);
 await page.waitForFunction(()=>document.getElementById('review-budget-summary').textContent==='Estimated · 120 KB / 4.8 MB');
 await page.click('#review-budget-summary');
 assert.equal(await page.locator('#review-budget-images').textContent(),'39.1 KB');
 assert.equal(await page.locator('#review-budget-top li').count(),2);
 assert.match(await page.locator('#review-budget-unused').textContent(),/2 unused assets/);

 holdFitBudget=true;
 await page.check('#review-auto-fit');
 await page.click('#review-export-menu > summary');
 await page.selectOption('#review-export-target','applovin-growth-playable');
 await page.waitForFunction(()=>document.getElementById('review-budget-summary').textContent==='Measured · 90 KB / 4.8 MB');
 releaseBudget();
 await page.waitForTimeout(100);
 assert.equal(await page.locator('#review-budget-summary').textContent(),'Measured · 90 KB / 4.8 MB');

 await page.click('#review-variant-add');
 await page.fill('#review-variant-id',variant.id);
 await page.fill('#review-variant-label',variant.label);
 await page.selectOption('#review-variant-preset','locale');
 await page.fill('#review-variant-language','en-US');
 await page.click('#review-variant-create');
 await page.locator('#review-variant-short-hook[aria-pressed=true]').waitFor();
 assert.equal(await page.locator('#review-variant-strip button').count(),3);
 await page.click('#review-variant-delta-summary');
 assert.match(await page.locator('#review-variant-delta-list').textContent(),/PLAY NOW/);
 assert.match(await page.locator('#review-variant-delta-list').textContent(),/INSTALL/);
 await page.click('#review-variant-compare');
 await page.waitForFunction(()=>document.getElementById('review-previews').dataset.compare==='true');
 assert.equal(await page.locator('#review-before figcaption').textContent(),'Base');
 assert.equal(await page.locator('#review-after figcaption').textContent(),variant.label);
 await page.click('#review-variant-reset');
 await page.locator('#review-variant-base[aria-pressed=true]').waitFor();
 assert.equal(await page.locator('#review-previews').getAttribute('data-compare'),'false');

 await page.click('#review-export-matrix');
 await page.check('#review-matrix-targets input[value="unity-ads-ua-playable"]');
 await page.click('#review-matrix-start');
 await page.waitForFunction(()=>document.getElementById('review-matrix-job').textContent.includes('0 of 2 combinations finished'));
 assert.equal(await page.locator('#review-note-text').isDisabled(),false);
 await page.click('#review-variant-base');
 await page.waitForFunction(()=>document.getElementById('review-matrix-job').textContent.includes('Failed combinations (1)'));
 assert.match(await page.locator('#review-matrix-job').textContent(),/Reduce the package size/);
 assert.equal(await page.evaluate(()=>{
  const failures=document.querySelector('.tora-matrix-failures'),successes=document.querySelector('.tora-matrix-successes');
  return Boolean(failures.compareDocumentPosition(successes)&Node.DOCUMENT_POSITION_FOLLOWING);
 }),true);
 assert.equal(matrixBody.revisionId,'initial');
 assert.deepEqual(matrixBody.variants,[variant.id]);
 assert.deepEqual(matrixBody.targets.sort(),['applovin-growth-playable','unity-ads-ua-playable']);
 assert.equal(matrixBody.fitTargetBudget,true);
 await page.click('.tora-matrix-failures a');
 await page.locator('#review-variant-short-hook[aria-pressed=true]').waitFor();
 assert.deepEqual(errors,[]);
});
