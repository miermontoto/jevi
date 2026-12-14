<script lang="ts">
  // añadir a una comida del día: búsqueda (sin texto, lo reciente), lo comido escrito en una frase, una comida
  // guardada, código de barras escaneado o tecleado, alta a mano de lo comido o de un alimento propio (con el ean si
  // off no lo tiene). cada alta registra una comida con sus líneas en la comida elegida
  import { untrack } from 'svelte';
  import {
    MAX_ITEM_KCAL,
    MEAL_LIBRARY_ERRORS,
    MEAL_SLOTS,
    NUTRITION_ERRORS,
    type FoodDetail,
    type FoodHit,
    type MealItemBasis,
    type MealItemInput,
    type MealSlot,
  } from '@jevi/contracts';
  import { m } from '$lib/paraglide/messages';
  import { api, apiErrorCode, ApiError } from '$lib/api';
  import { defaultSlot, draftToNutrients, emptyDraft, kcal, parseAmount, SLOT_LABELS, SOURCE_LABELS, today } from '$lib/nutrition';
  import BarcodeScanner from './BarcodeScanner.svelte';
  import FoodPanel from './FoodPanel.svelte';
  import MealText from './MealText.svelte';
  import NutrientFields from './NutrientFields.svelte';
  import SavedMeals from './SavedMeals.svelte';

  let { date, onDone, onCancel }: { date: string; onDone: () => void; onCancel: () => void } = $props();

  const SEARCH_DEBOUNCE_MS = 250;
  const HTTP_BAD_REQUEST = 400;
  const HTTP_TOO_MANY = 429;
  // un día pasado o futuro no sabe la hora: la comida del mediodía
  const OTHER_DAY_SLOT: MealSlot = 'lunch';

  type View = 'search' | 'text' | 'saved' | 'scan' | 'detail' | 'manual' | 'create';

  let slot = $state<MealSlot>(untrack(() => (date === today() ? defaultSlot() : OTHER_DAY_SLOT)));
  let view = $state<View>('search');
  let query = $state('');
  let results = $state<FoodHit[]>([]);
  let searched = $state(false);
  let detail = $state<FoodDetail | null>(null);
  let typedEan = $state('');
  let notice = $state<string | null>(null);
  let error = $state<string | null>(null);
  let busy = $state(false);
  let manual = $state({ name: '', draft: emptyDraft() });
  let created = $state({ name: '', brand: '', ean: '', serving: '', draft: emptyDraft() });

  // la última búsqueda gana: una respuesta lenta de una consulta anterior no pisa la actual
  let searchSeq = 0;
  $effect(() => {
    const q = query.trim();
    const seq = ++searchSeq;
    const timer = setTimeout(
      () =>
        api
          .searchFoods(q)
          .then(({ results: hits }) => {
            if (seq !== searchSeq) return;
            results = hits;
            searched = true;
          })
          .catch((err: unknown) => console.error('[food] búsqueda fallida:', err)),
      q ? SEARCH_DEBOUNCE_MS : 0,
    );
    return () => clearTimeout(timer);
  });

  function go(next: View) {
    view = next;
    error = null;
  }

  async function task(what: string, run: () => Promise<void>) {
    busy = true;
    error = null;
    try {
      await run();
    } catch (err) {
      const code = apiErrorCode(err);
      if (code === NUTRITION_ERRORS.tooMuchEnergy) error = m.food_too_much_energy({ max: MAX_ITEM_KCAL });
      else if (code === NUTRITION_ERRORS.unknownFood) error = m.food_unknown();
      else if (code === NUTRITION_ERRORS.duplicateEan) error = m.userfood_duplicate();
      else if (code === MEAL_LIBRARY_ERRORS.libraryFull) error = m.library_full();
      else if (code === NUTRITION_ERRORS.rateLimited) error = m.rate_limited();
      else {
        console.error(`[food] ${what} fallido:`, err);
        error = m.error_generic();
      }
    } finally {
      busy = false;
    }
  }

  const open = (hit: FoodHit) =>
    task('ficha', async () => {
      detail = await api.food(hit.ref);
      go('detail');
    });

  const logItems = (items: MealItemInput[]) =>
    task('registro', async () => {
      await api.logMeal({ localDate: date, slot, items });
      onDone();
    });
  const log = (item: MealItemInput) => logItems([item]);

  const addDetail = (grams: number, basis: Exclude<MealItemBasis, 'manual'>) => detail && log({ ref: detail.ref, grams, basis });

  function lookup(code: string) {
    notice = null;
    void task('código de barras', async () => {
      try {
        const result = await api.barcode(code.trim());
        if (result.status === 'found') {
          detail = result.food;
          go('detail');
        } else if (result.status === 'pending') {
          notice = m.barcode_pending();
          go('search');
        } else {
          notice = m.barcode_not_found();
          created = { name: result.name ?? '', brand: result.brand ?? '', ean: result.ean, serving: '', draft: emptyDraft() };
          go('create');
        }
      } catch (err) {
        if (!(err instanceof ApiError) || ![HTTP_BAD_REQUEST, HTTP_TOO_MANY].includes(err.status)) throw err;
        notice = err.status === HTTP_BAD_REQUEST ? m.barcode_invalid() : m.barcode_rate_limited();
        go('search');
      }
    });
  }

  function submitTyped(event: SubmitEvent) {
    event.preventDefault();
    if (typedEan.trim()) lookup(typedEan);
  }

  function submitManual(event: SubmitEvent) {
    event.preventDefault();
    const nutrients = draftToNutrients(manual.draft);
    if (nutrients && manual.name.trim()) void log({ name: manual.name.trim(), nutrients });
  }

  function submitCreated(event: SubmitEvent) {
    event.preventDefault();
    const per100 = draftToNutrients(created.draft);
    if (!per100 || !created.name.trim()) return;
    void task('alimento propio', async () => {
      const food = await api.createUserFood({
        name: created.name.trim(),
        brand: created.brand.trim() || null,
        ean: created.ean.trim() || null,
        servingG: parseAmount(created.serving),
        per100,
      });
      notice = null;
      detail = await api.food(food.ref);
      go('detail');
    });
  }
</script>

<section class="card add">
  <div class="row">
    <label class="slot">
      <span>{m.food_add_to()}</span>
      <select bind:value={slot}>
        {#each MEAL_SLOTS as value (value)}<option {value}>{SLOT_LABELS[value]()}</option>{/each}
      </select>
    </label>
    <button type="button" class="button secondary" onclick={view === 'search' ? onCancel : () => go('search')}>
      {view === 'search' ? m.action_cancel() : m.action_back()}
    </button>
  </div>

  {#if notice}<p class="notice" role="status">{notice}</p>{/if}

  {#if view === 'search'}
    <input type="search" placeholder={m.food_search_placeholder()} aria-label={m.food_search_label()} bind:value={query} />
    <div class="row wrap">
      <button type="button" class="button secondary" onclick={() => go('text')}>{m.meal_text_open()}</button>
      <button type="button" class="button secondary" onclick={() => go('saved')}>{m.saved_meals_title()}</button>
      <button type="button" class="button secondary" onclick={() => go('scan')}>{m.barcode_scan()}</button>
      <button type="button" class="button secondary" onclick={() => go('manual')}>{m.manual_entry()}</button>
      <button type="button" class="button secondary" onclick={() => go('create')}>{m.userfood_new()}</button>
    </div>
    <form class="row" onsubmit={submitTyped}>
      <input type="text" inputmode="numeric" autocomplete="off" placeholder={m.barcode_typed()} aria-label={m.barcode_typed()} bind:value={typedEan} />
      <button class="button secondary" type="submit" disabled={busy}>{m.barcode_lookup()}</button>
    </form>

    {#if !query.trim() && results.length}<h2>{m.food_recent()}</h2>{/if}
    {#if results.length}
      <ul class="results">
        {#each results as hit (hit.ref)}
          <li>
            <button type="button" class="hit" disabled={busy} onclick={() => open(hit)}>
              <span class="name">{hit.name}{#if hit.brand}<span class="muted"> · {hit.brand}</span>{/if}</span>
              <span class="meta"><span class="badge neutral">{SOURCE_LABELS[hit.source]()}</span> <span class="muted">{kcal(hit.per100.kcal)}</span></span>
            </button>
          </li>
        {/each}
      </ul>
    {:else if query.trim() && searched}
      <p class="muted">{m.food_no_results()}</p>
    {/if}
  {:else if view === 'text'}
    <MealText {busy} run={task} onLog={logItems} />
  {:else if view === 'saved'}
    <h2>{m.saved_meals_title()}</h2>
    {#await api.savedMeals() then { meals }}
      <SavedMeals {meals} {date} {slot} manage onLogged={onDone} />
    {:catch}
      <p class="error" role="alert">{m.error_generic()}</p>
    {/await}
  {:else if view === 'scan'}
    <BarcodeScanner onDetect={lookup} />
  {:else if view === 'detail' && detail}
    {#key detail.ref}<FoodPanel food={detail} {busy} onAdd={addDetail} />{/key}
  {:else if view === 'manual'}
    <form class="form" onsubmit={submitManual}>
      <h2>{m.manual_entry()}</h2>
      <p class="muted">{m.manual_hint()}</p>
      <label><span>{m.field_name()}</span><input type="text" required bind:value={manual.name} /></label>
      <NutrientFields bind:draft={manual.draft} />
      <button class="button" type="submit" disabled={busy}>{m.action_add()}</button>
    </form>
  {:else if view === 'create'}
    <form class="form" onsubmit={submitCreated}>
      <h2>{m.userfood_new()}</h2>
      <label><span>{m.field_name()}</span><input type="text" required bind:value={created.name} /></label>
      <label><span>{m.userfood_brand()}</span><input type="text" bind:value={created.brand} /></label>
      <label><span>{m.barcode_typed()}</span><input type="text" inputmode="numeric" bind:value={created.ean} /></label>
      <label><span>{m.userfood_serving()}</span><input type="text" inputmode="decimal" bind:value={created.serving} /></label>
      <p class="muted">{m.userfood_per100()}</p>
      <NutrientFields bind:draft={created.draft} />
      <button class="button" type="submit" disabled={busy}>{m.action_save()}</button>
    </form>
  {/if}

  {#if error}<p class="error" role="alert">{error}</p>{/if}
</section>

<style>
  .add,
  .form {
    display: grid;
    gap: var(--sp-3);
  }
  .row {
    display: flex;
    align-items: end;
    justify-content: space-between;
    gap: var(--sp-2);
  }
  .row.wrap {
    flex-wrap: wrap;
    justify-content: start;
  }
  .row input {
    flex: 1;
  }
  .slot {
    flex: 0 1 12em;
  }
  .slot,
  .form label {
    display: grid;
    gap: var(--sp-1);
  }
  .results {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .hit {
    display: flex;
    width: 100%;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--sp-3);
    padding: var(--sp-2) 0;
    border: 0;
    border-bottom: 1px solid var(--rule);
    background: none;
    color: var(--text);
    font: inherit;
    text-align: start;
    cursor: pointer;
  }
  .meta {
    white-space: nowrap;
  }
</style>
