export function matchesRecipe(
  result: {
    snapshot: string;
    cutoff: string;
    request: Record<string, string | number>;
  },
  recipe: Record<string, string | number>,
) {
  return (
    result.snapshot === recipe.snapshot &&
    result.cutoff === recipe.effective &&
    Object.keys(result.request).length === Object.keys(recipe).length &&
    Object.entries(recipe).every(([k, v]) => result.request[k] === v)
  );
}
