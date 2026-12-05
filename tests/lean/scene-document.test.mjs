import test from 'node:test';
import assert from 'node:assert/strict';
import {identityMatrix,validateMatrix,multiplyMatrix,inverseMatrix} from '../../scripts/lean/matrix.mjs';

const equalMatrix=(actual,expected)=>actual.forEach((value,index)=>assert.ok(Math.abs(value-expected[index])<1e-9,`${actual} != ${expected}`));

test('affine helpers preserve identity and compose translation, rotation, scale, and skew',()=>{
 const source=[0,2,-3,0,11,17],inverse=inverseMatrix(source);
 equalMatrix(multiplyMatrix(source,inverse),identityMatrix());
 equalMatrix(multiplyMatrix(identityMatrix(),source),source);
 equalMatrix(multiplyMatrix([1,.2,.4,1,9,13],[2,1,0,3,100,20]),[2.4,1.4,1.2,3,117,53]);
});
test('matrix helpers reject malformed and singular transforms',()=>{
 assert.throws(()=>validateMatrix([1,0,0,1]),/E_SCENE_MATRIX/);
 assert.throws(()=>validateMatrix([1,0,0,Number.NaN,0,0]),/E_SCENE_MATRIX/);
 assert.throws(()=>inverseMatrix([1,1,1,1,0,0]),/E_SCENE_SINGULAR_TRANSFORM/);
 assert.throws(()=>inverseMatrix([0,0,0,0,0,0]),/E_SCENE_SINGULAR_TRANSFORM/);
});
