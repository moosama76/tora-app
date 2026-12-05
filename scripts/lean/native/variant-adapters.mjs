import {createProjectIndex} from './project-index.mjs';
import {sortPuzzleCompatibility} from './modules/sort-puzzle.mjs';

export const variantAdapters=Object.freeze([sortPuzzleCompatibility]);
export function variantAdapterForProject(project){
 const index=createProjectIndex(project);
 return variantAdapters.find(adapter=>adapter.matches(index))??null;
}
