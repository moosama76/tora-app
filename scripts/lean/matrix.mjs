const check=(value,code)=>{if(!value)throw Error(code);};
export const identityMatrix=()=>[1,0,0,1,0,0];
export function validateMatrix(matrix){check(Array.isArray(matrix)&&matrix.length===6&&matrix.every(Number.isFinite),'E_SCENE_MATRIX');return matrix;}
export function multiplyMatrix(left,right){validateMatrix(left);validateMatrix(right);return [left[0]*right[0]+left[2]*right[1],left[1]*right[0]+left[3]*right[1],left[0]*right[2]+left[2]*right[3],left[1]*right[2]+left[3]*right[3],left[0]*right[4]+left[2]*right[5]+left[4],left[1]*right[4]+left[3]*right[5]+left[5]];}
export function inverseMatrix(matrix){validateMatrix(matrix);const determinant=matrix[0]*matrix[3]-matrix[1]*matrix[2];check(Math.abs(determinant)>1e-12,'E_SCENE_SINGULAR_TRANSFORM');return [matrix[3]/determinant,-matrix[1]/determinant,-matrix[2]/determinant,matrix[0]/determinant,(matrix[2]*matrix[5]-matrix[3]*matrix[4])/determinant,(matrix[1]*matrix[4]-matrix[0]*matrix[5])/determinant];}
