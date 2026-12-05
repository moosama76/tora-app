import schema from '../../../packages/creative-project/project-v21.schema.json' with {type:'json'};

const kinds=variants=>variants.map(variant=>variant.properties.kind.const??variant.properties.kind.enum?.[0]).filter(Boolean);
const fields=variants=>Object.fromEntries(variants.map(variant=>{
 const kind=variant.properties.kind.const??variant.properties.kind.enum?.[0];
 return [kind,Object.keys(variant.properties).filter(key=>key!=='kind')];
}));

export const schemaEvents=Object.freeze(kinds(schema.properties.events.items.oneOf));
export const schemaActions=Object.freeze(fields(schema.properties.eventBindings.items.properties.actions.items.oneOf));
