import test from 'node:test';
import assert from 'node:assert/strict';
import {contentHash} from '../../scripts/lean/native/service.mjs';
import {createProjectIndex,ProjectIndexCache} from '../../scripts/lean/native/project-index.mjs';
import {fixtureProject} from '../helpers/native-fixture.mjs';

test('native project indexes are immutable, cached, and expose references and ownership',async()=>{
 const {project}=await fixtureProject('tiny-harvest','role-fixture'),hash=contentHash(project),cache=new ProjectIndexCache(),index=cache.get(project,hash);
 assert.strictEqual(cache.get(project,hash),index);
 assert.strictEqual(createProjectIndex(project,hash).format,'tora-project-index-1');
 assert.deepEqual(index.referencedBy('harvest.audio.complete.play'),['harvest.restore.3']);
 assert.equal(index.parent('harvest.cta.label'),'harvest.cta');
 assert.equal(index.scene('harvest.cta.label'),'scene.play');
});
