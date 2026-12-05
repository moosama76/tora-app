import {createProjectIndex} from './project-index.mjs';
import {harvestQaAdapter} from './modules/harvest-restore.mjs';
import {salvageQaAdapter} from './modules/star-salvage.mjs';
import {sortPuzzleCompatibility} from './modules/sort-puzzle.mjs';

export const qaAdapters=Object.freeze([harvestQaAdapter,salvageQaAdapter,sortPuzzleCompatibility]);
export function qaAdapterForProject(project){
 const index=createProjectIndex(project);
 return qaAdapters.find(adapter=>adapter.matches(index))??null;
}
