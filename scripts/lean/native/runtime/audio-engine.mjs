/* global atob */
export function createAudioEngine({byId,assets,getVariables,diagnose,getHostVolume}){
 const audioSources=new Set(),decodedAudio=new Map(),decodedLoopAudio=new Map(),loopingAudio=new Set(),pendingLoopAudio=new Map(),audioVoices=new Map(),audioCooldowns=new Map(),audioPitchCounts=new Map();
 let audio,audioUnlock,audioEpoch=0,blockedAudio=0;
 const stop=()=>{audioEpoch++;loopingAudio.clear();pendingLoopAudio.clear();audioCooldowns.clear();audioPitchCounts.clear();for(const source of audioSources)try{source.stop();}catch{/* A completed voice may already be stopped. */}audioSources.clear();audioVoices.clear();};
 const flushPendingMusic=()=>{
  if(!audio||audio.state!=='running'||!pendingLoopAudio.size)return;
  const queued=[...pendingLoopAudio.values()];
  pendingLoopAudio.clear();
  for(const b of queued)void sound(b);
 };
 const unlock=(fromGesture=false)=>{if(!audio)return Promise.resolve(undefined);if(audio.state==='running'){Promise.resolve().then(flushPendingMusic);return Promise.resolve(audio);}if(!audioUnlock||fromGesture){const context=audio,attempt=Promise.resolve().then(()=>context.resume()).then(()=>{if(context.state==='running'){flushPendingMusic();return context;}return undefined;}).catch(()=>undefined).finally(()=>{if(audioUnlock===attempt)audioUnlock=undefined;});audioUnlock=attempt;}return audioUnlock;};
 const updateMix=()=>{const voices=[...audioVoices.values()],speaking=voices.some(voice=>voice.bus==='voice'),stinger=voices.some(voice=>voice.bus==='stinger'),duck=stinger?.2:speaking?.25:1;for(const voice of voices){const volume=voice.volume*getHostVolume()*(voice.bus==='music'?duck:1);if(voice.gain.gain.setTargetAtTime)voice.gain.gain.setTargetAtTime(volume,audio.currentTime,.04);else voice.gain.gain.value=volume;}};
 const buildSeamlessLoopBuffer=(context,buffer)=>{
  if(!buffer||typeof context.createBuffer!=='function'||typeof buffer.getChannelData!=='function'||!buffer.numberOfChannels)return buffer;
  const sr=buffer.sampleRate||44100,len=buffer.length;
  if(len<Math.round(sr*.2))return buffer;
  const channels=buffer.numberOfChannels,thresh=.002;
  let first=len,last=0;
  for(let c=0;c<channels;c++){
   const data=buffer.getChannelData(c);
   for(let i=0;i<first;i++)if(Math.abs(data[i])>thresh){first=i;break;}
   for(let i=len-1;i>last;i--)if(Math.abs(data[i])>thresh){last=i;break;}
  }
  if(first>=last)return buffer;
  const activeLen=last-first+1;
  if(activeLen<Math.round(sr*.15))return buffer;
  const fadeLen=Math.min(Math.round(sr*.06),Math.floor(activeLen*.1)),outLen=activeLen-fadeLen;
  if(fadeLen<8||outLen<Math.round(sr*.1))return buffer;
  const out=context.createBuffer(channels,outLen,sr);
  for(let c=0;c<channels;c++){
   const src=buffer.getChannelData(c),dst=out.getChannelData(c);
   for(let i=0;i<fadeLen;i++){const t=i/fadeLen;dst[i]=src[first+i]*Math.sin(t*Math.PI*.5)+src[first+outLen+i]*Math.cos(t*Math.PI*.5);}
   for(let i=fadeLen;i<outLen;i++)dst[i]=src[first+i];
  }
  return out;
 };
 const connectVoice=(source,gain,b)=>{const bus=b.parameters.bus??'sfx';source.connect(gain);gain.connect(audio.destination);audioSources.add(source);audioVoices.set(source,{gain,bus,volume:b.parameters.volume});source.onended=()=>{audioSources.delete(source);audioVoices.delete(source);if(b.parameters.loop)loopingAudio.delete(b.id);updateMix();};updateMix();};
 async function sound(b){
  if(audioSources.size>=32)return;
  const shouldLoop=Boolean(b.parameters.loop);
  if(!audio){if(shouldLoop)pendingLoopAudio.set(b.id,b);return;}
  const context=audio,epoch=audioEpoch,cooldown=b.parameters.cooldownMs??45,now=context.currentTime;
  if(cooldown>0&&now-(audioCooldowns.get(b.id)??-Infinity)<cooldown/1000)return;
  if(shouldLoop&&loopingAudio.has(b.id))return;
  const target=byId.get(b.componentId),asset=assets.get(target?.assetSlots[0]?.assetId),isSampled=asset?.mime==='audio/wav'||asset?.mime==='audio/mpeg';
  if(!isSampled&&b.parameters.allowSynthFallback===false){blockedAudio++;return;}
  audioCooldowns.set(b.id,now);
  if(context.state!=='running'&&!await unlock()){if(shouldLoop)pendingLoopAudio.set(b.id,b);return;}
  if(audio!==context||context.state!=='running'||epoch!==audioEpoch||audioSources.size>=32)return;
  const variables=getVariables(),count=audioPitchCounts.get(b.id)??0,pattern=[0,-.5,.5,-1,1],jitter=(b.parameters.pitchJitter??0)*pattern[count%pattern.length],combo=Number(variables[b.parameters.pitchVariableId]??0),pitch=Math.max(-12,Math.min(12,jitter+combo*(b.parameters.pitchStep??0))),playbackRate=2**(pitch/12);
  audioPitchCounts.set(b.id,count+1);
  if(isSampled){
   if(shouldLoop)loopingAudio.add(b.id);
   try{
    let buffer=decodedAudio.get(asset.hash);
    if(!buffer){const bin=atob(asset.data),raw=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)raw[i]=bin.charCodeAt(i);buffer=await new Promise((resolve,reject)=>{
     const pending=context.decodeAudioData(raw.buffer,resolve,reject);
     if(pending&&typeof pending.then==='function')pending.then(resolve,reject);
    });decodedAudio.set(asset.hash,buffer);}
    if(audio!==context||context.state!=='running'||epoch!==audioEpoch||audioSources.size>=32){if(shouldLoop&&epoch===audioEpoch)loopingAudio.delete(b.id);return;}
    let playBuffer=buffer;
    if(shouldLoop){playBuffer=decodedLoopAudio.get(asset.hash);if(!playBuffer){playBuffer=buildSeamlessLoopBuffer(context,buffer);decodedLoopAudio.set(asset.hash,playBuffer);}}
    const source=context.createBufferSource(),gain=context.createGain();source.buffer=playBuffer;source.loop=shouldLoop;if(source.playbackRate)source.playbackRate.value=playbackRate;if(shouldLoop&&gain.gain.setValueAtTime&&gain.gain.linearRampToValueAtTime){gain.gain.setValueAtTime(.0001,context.currentTime);gain.gain.linearRampToValueAtTime(b.parameters.volume,context.currentTime+.025);}else gain.gain.value=b.parameters.volume;connectVoice(source,gain,b);source.start();
   }catch{loopingAudio.delete(b.id);diagnose('Audio decode failed');}
   return;
  }
  const o=context.createOscillator(),g=context.createGain();o.frequency.value=b.parameters.frequency*playbackRate;o.type='sine';g.gain.setValueAtTime(b.parameters.volume,context.currentTime);g.gain.exponentialRampToValueAtTime(.001,context.currentTime+b.parameters.seconds);connectVoice(o,g,b);o.start();o.stop(context.currentTime+b.parameters.seconds);
 }
 const ensure=(fromGesture=false)=>{try{const Audio=globalThis.AudioContext??globalThis.webkitAudioContext;if(Audio&&!audio){audio=new Audio();audio.addEventListener?.('statechange',()=>{if(audio?.state==='running')flushPendingMusic();});}void unlock(fromGesture);}catch{/* Muted interaction remains playable when audio is unavailable. */}};
 return {
  get context(){return audio;},set context(value){audio=value;},
  get state(){return audio?.state??'locked';},get voices(){return audioSources.size;},get blocked(){return blockedAudio;},
  resetBlocked(){blockedAudio=0;},stop,flushPendingMusic,unlock,updateMix,sound,ensure,
 };
}
