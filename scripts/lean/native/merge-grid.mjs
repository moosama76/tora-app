const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const behaviorParts=(behavior,options)=>{
 const parameters=behavior?.parameters??behavior??{};
 return {parameters,behaviorId:options.behaviorId??behavior?.id??'merge-grid'};
};

/** Deterministic row-major merge-grid state. Rendering and native instance allocation are injectable. */
export function createMergeGrid(behavior,options={}){
 const {parameters:p,behaviorId}=behaviorParts(behavior,options);
 const rows=p.rows??4,columns=p.columns??4,maxTier=p.maxTier??2,gap=p.gapPx??4;
 const cellWidth=p.cellWidth??64,cellHeight=p.cellHeight??64;
 const prototypes=p.tierPrototypeIds??[];
 const cells=Array(rows*columns).fill(null),tiles=new Map(),localVariables=new Map();
 const pending=[];
 let nextId=1,highestTier=0,fullEmitted=false,maxTierEmitted=false;
 const indexOf=(row,column)=>row*columns+column;
 const cellCenter=(row,column)=>({x:column*(cellWidth+gap)+cellWidth/2,y:row*(cellHeight+gap)+cellHeight/2});
 const read=(id,fallback=0)=>id?(options.getVariable?.(id)??localVariables.get(id)??fallback):fallback;
 const write=(id,value)=>{if(!id)return;localVariables.set(id,value);options.setVariable?.(id,value);};
 const emit=(kind,detail={})=>{const event={kind,behaviorId,...detail};pending.push(event);options.onEvent?.(kind,event);};
 const syncVariables=()=>{
  write(p.occupiedCountVariableId,tiles.size);
  write(p.highestTierVariableId,highestTier);
 };
 const cellAt=(x,y)=>{
  if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0)return null;
  const column=Math.floor(x/(cellWidth+gap)),row=Math.floor(y/(cellHeight+gap));
  if(row<0||row>=rows||column<0||column>=columns)return null;
  const localX=x-column*(cellWidth+gap),localY=y-row*(cellHeight+gap);
  if(localX>=cellWidth||localY>=cellHeight)return null;
  return {row,column,index:indexOf(row,column)};
 };
 const place=(tile,row,column)=>{
  const index=indexOf(row,column),position=cellCenter(row,column);
  Object.assign(tile,{row,column,index,...position});
  cells[index]=tile;tiles.set(tile.id,tile);
  return tile;
 };
 const allocate=(tier,row,column,{emitFull=true}={})=>{
  const index=indexOf(row,column);
  if(cells[index])return null;
  const prototypeId=prototypes[tier-1];
  if(!prototypeId)return null;
  let tile={id:`${options.idPrefix??behaviorId}.${nextId++}`,tier,prototypeId};
  if(typeof options.spawnPrototype==='function'){
   const supplied=options.spawnPrototype(prototypeId,{...tile,...cellCenter(row,column),row,column,index});
   if(supplied===undefined||supplied===null)return null;
   if(typeof supplied==='string')tile.id=supplied;
   else if(typeof supplied==='object')tile={...tile,...supplied,id:supplied.id??tile.id};
  }
  if(tiles.has(tile.id))throw Error('E_GRID_INSTANCE_ID');
  place(tile,row,column);
  highestTier=Math.max(highestTier,tier);
  if(tier===maxTier&&!maxTierEmitted){maxTierEmitted=true;emit('gridMaxTier',{tier,instanceId:tile.id,row,column});}
  fullEmitted=false;
  if(tiles.size===cells.length){fullEmitted=true;if(emitFull)emit('gridFull',{occupiedCount:tiles.size});}
  syncVariables();
  return tile;
 };
 const spawnInGrid=(tier=1)=>{
  if(!Number.isInteger(tier)||tier<1||tier>maxTier)return null;
  const index=cells.findIndex(cell=>cell===null);
  if(index<0){if(!fullEmitted){fullEmitted=true;emit('gridFull',{occupiedCount:tiles.size});}return null;}
  return allocate(tier,Math.floor(index/columns),index%columns);
 };
 const reject=tile=>({type:'reject',instanceId:tile.id,snapBack:cellCenter(tile.row,tile.column)});
 const drop=(instanceId,row,column)=>{
  const source=tiles.get(instanceId);
  if(!source||!Number.isInteger(row)||!Number.isInteger(column)||row<0||row>=rows||column<0||column>=columns)return source?reject(source):null;
  const destinationIndex=indexOf(row,column),target=cells[destinationIndex];
  if(target?.id===source.id)return {type:'move',instanceId:source.id,row,column,tier:source.tier};
  if(!target){
   cells[source.index]=null;place(source,row,column);fullEmitted=false;syncVariables();
   return {type:'move',instanceId:source.id,row,column,tier:source.tier};
  }
  if(source.tier===target.tier&&source.tier<maxTier){
   const sourceId=source.id,targetId=target.id,tier=source.tier+1;
   if(!prototypes[tier-1])return reject(source);
   cells[source.index]=null;cells[destinationIndex]=null;
   tiles.delete(sourceId);tiles.delete(targetId);
   options.despawnInstance?.(sourceId,source);options.despawnInstance?.(targetId,target);
   const merged=allocate(tier,row,column,{emitFull:false});
   if(!merged){syncVariables();return null;}
   write(p.scoreVariableId,read(p.scoreVariableId)+2**(tier-1));
   emit('gridMerge',{sourceId,targetId,instanceId:merged.id,fromTier:tier-1,tier,row,column});
   syncVariables();
   return {type:'merge',sourceId,targetId,instanceId:merged.id,fromTier:tier-1,tier,row,column};
  }
  if(source.tier===target.tier)return reject(source);
  const sourceIndex=source.index;
  cells[sourceIndex]=target;place(target,source.row,source.column);
  place(source,row,column);
  syncVariables();
  return {type:'swap',sourceId:source.id,targetId:target.id,row,column};
 };
 const dropAt=(instanceId,x,y)=>{
  const tile=tiles.get(instanceId);if(!tile)return null;
  const cell=cellAt(x,y);return cell?drop(instanceId,cell.row,cell.column):reject(tile);
 };
 const remove=instanceId=>{
  const tile=tiles.get(instanceId);if(!tile)return false;
  cells[tile.index]=null;tiles.delete(instanceId);fullEmitted=false;syncVariables();return true;
 };
 const reset=()=>{
  for(const tile of tiles.values())options.despawnInstance?.(tile.id,tile);
  cells.fill(null);tiles.clear();pending.length=0;nextId=1;highestTier=0;fullEmitted=false;maxTierEmitted=false;
  write(p.scoreVariableId,0);syncVariables();
 };
 const snapshot=()=>({
  behaviorId,rows,columns,occupiedCount:tiles.size,highestTier,score:read(p.scoreVariableId),
  cells:cells.map(tile=>tile?{...tile}:null),
 });
 syncVariables();
 return {cellAt,cellCenter,spawnInGrid,spawn:spawnInGrid,drop,dropAt,remove,reset,snapshot,drainEvents:()=>pending.splice(0)};
}

export const animationEasings=Object.freeze({
 linear:t=>t,
 'ease-in':t=>t*t,
 'ease-out':t=>1-(1-t)*(1-t),
 'ease-in-out':t=>t<.5?2*t*t:1-(-2*t+2)**2/2,
 'back-out':t=>{const c=1.70158;return 1+(c+1)*(t-1)**3+c*(t-1)**2;},
});

/** Ordered, deterministic keyframe playback with injectable property I/O. */
export function createAnimationSequence(behavior,options={}){
 const {parameters:p}=behaviorParts(behavior,options),behaviorId=options.behaviorId??behavior?.id??'animation-sequence';
 const steps=p.steps??[],loop=Boolean(p.loop),values=new Map();
 const read=property=>options.read?.(property)??values.get(property)??0;
 const write=(property,value)=>{values.set(property,value);options.write?.(property,value);};
 let active=false,index=0,elapsed=0,from=0,completed=0,stepPrepared=false;
 const prepare=()=>{
  const step=steps[index];from=step.fromCurrent?read(step.property):(step.from??0);
  stepPrepared=true;
  write(step.property,from);
 };
 const start=()=>{if(!steps.length)return false;active=true;index=0;elapsed=0;completed=0;stepPrepared=false;if(!(steps[0].delay>0))prepare();return true;};
 const stop=()=>{active=false;};
 const complete=()=>{
  completed++;active=false;
  options.onComplete?.({kind:'animationComplete',behaviorId,cycle:completed});
 };
 const advance=seconds=>{
  if(!active||!Number.isFinite(seconds)||seconds<0)return snapshot();
  let remaining=seconds,guard=0;
  while(active&&guard++<=steps.length*1024+1){
   const step=steps[index],delay=step.delay??0,duration=delay+step.seconds,left=duration-elapsed;
   if(remaining<left){
    elapsed+=remaining;
    if(elapsed>=delay){
     if(!stepPrepared)prepare();
     const t=clamp((elapsed-delay)/step.seconds,0,1),ease=animationEasings[step.easing??'ease-out']??animationEasings['ease-out'];
     write(step.property,from+(step.to-from)*ease(t));
    }
    break;
   }
   remaining-=Math.max(0,left);
   if(!stepPrepared)prepare();
   write(step.property,step.to);
   index++;
   if(index===steps.length){
    if(!loop){complete();break;}
    completed++;options.onComplete?.({kind:'animationComplete',behaviorId,cycle:completed});
    if(!active)break;
    index=0;
   }
   elapsed=0;stepPrepared=false;
   if(!(steps[index].delay>0))prepare();
   if(remaining===0)break;
  }
  return snapshot();
 };
 const snapshot=()=>({behaviorId,active,index,elapsed,completed,values:Object.fromEntries(values)});
 return {start,stop,step:advance,snapshot,get active(){return active;}};
}
