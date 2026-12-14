// recetas del titular (/api/recipes): listar, ver, crear, reemplazar y borrar. se registran por /api/meals como un
// alimento más (recipe:<id>), por raciones o gramos
import { Hono, type Context } from 'hono';
import { DEFAULT_LOCALE, type Recipe, type RecipesResponse } from '@jevi/contracts';
import { deleteRecipe, getRecipe, listRecipes } from '../queries/recipes.js';
import { recipeView, saveRecipe } from '../services/recipes.js';
import { idSchema, recipeSchema } from './nutrition-schemas.js';
import { API_ERRORS, HTTP_STATUS } from '../constants.js';
import { requireHealthConsent } from './guards.js';
import type { AppEnv } from '../app-env.js';

const SAVE_ERRORS = {
  unknown_food: [API_ERRORS.unknownFood, HTTP_STATUS.unprocessable],
  library_full: [API_ERRORS.libraryFull, HTTP_STATUS.conflict],
  too_much_energy: [API_ERRORS.tooMuchEnergy, HTTP_STATUS.unprocessable],
} as const;

const invalid = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
const notFound = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);

async function save(c: Context<AppEnv>, id: number | null) {
  const body = recipeSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return invalid(c);
  const user = c.get('user');
  const result = saveRecipe(user.id, id, body.data, user.locale ?? DEFAULT_LOCALE);
  if (!result) return notFound(c);
  if ('error' in result) {
    const [error, status] = SAVE_ERRORS[result.error];
    return c.json({ error }, status);
  }
  return c.json<Recipe>(result, id === null ? HTTP_STATUS.created : HTTP_STATUS.ok);
}

const recipes = new Hono<AppEnv>();
recipes.use(requireHealthConsent);

recipes.get('/', (c) => c.json<RecipesResponse>({ recipes: listRecipes(c.get('user').id).map(recipeView) }));

recipes.get('/:id', (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  if (!id.success) return invalid(c);
  const row = getRecipe(c.get('user').id, id.data);
  return row ? c.json<Recipe>(recipeView(row)) : notFound(c);
});

recipes.post('/', (c) => save(c, null));

recipes.put('/:id', (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  return id.success ? save(c, id.data) : invalid(c);
});

recipes.delete('/:id', (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  if (!id.success) return invalid(c);
  return deleteRecipe(c.get('user').id, id.data) ? c.body(null, HTTP_STATUS.noContent) : notFound(c);
});

export default recipes;
