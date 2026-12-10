import { useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useIdentity } from '../context/IdentityContext.js';
import { RestaurantMenuContext } from '../context/RestaurantMenuContext.js';
import { menuOwnerKey } from '../utils/restaurantMenuState.js';
import { formatMenuETB, MENU_LIMITS, validateMenuDraft } from '../../shared/restaurantMenu.js';
import AccessGate from './AccessGate.jsx';
import MenuPage from './MenuPage.jsx';
import EditMenuPage from './EditMenuPage.jsx';
import MenuForm from './MenuForm.jsx';
import MenuDialog from './MenuDialog.jsx';
import FoodImage from './FoodImage.jsx';

const LiveMenu = ({ controller, owner, editing, reloadAccess }) => {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [params, setParams] = useSearchParams();
  const requested = params.get('item') || '', handled = useRef('');
  useEffect(() => {
    if (editing && requested && requested !== handled.current && requested !== state.linkedId && state.owner === owner && state.phase === 'ready' && !state.dialog) {
      handled.current = requested; controller.open('edit', requested, owner);
    }
  }, [controller, editing, requested, state.owner, state.phase, state.dialog, state.linkedId, owner]);
  if (state.owner !== owner) return <p className="menu-state" role="status">Checking restaurant menu access…</p>;
  const locked = Boolean(state.dialog) || state.saving;
  const selectedItem = state.items.find((item) => item.id === requested);
  const recovery = state.blocked && <section className="profile-conflict" aria-labelledby="menu-review-title">
    <h3 id="menu-review-title">{state.dialog === 'create' ? 'Check the creation result' : 'Review the current item'}</h3>
    <p>Your input is kept. This check only reads; it will not repeat the write.</p>
    {state.dialog === 'create' && <p className="menu-helper">Creation key: {state.operationKey}. Kept in memory across pages, not after a full refresh. Resolve this result before starting another creation.</p>}
    <button className="button-secondary" type="button" disabled={state.reviewing || state.saving} onClick={controller.review}>{state.reviewing ? 'Checking current state…' : state.dialog === 'create' ? 'Check creation result' : 'Load current item for review'}</button>
    {state.review && <><dl className="profile-details">
      <div><dt>Current name</dt><dd>{state.review.name}</dd></div><div><dt>Current description</dt><dd>{state.review.description}</dd></div><div><dt>Current price</dt><dd>{formatMenuETB(state.review.priceMinor)}</dd></div><div><dt>Current image URL</dt><dd>{state.review.image || 'No photo'}</dd></div><div><dt>Current state</dt><dd>{state.review.archived ? 'Archived' : state.review.isAvailable ? 'Available' : 'Unavailable'} · Version {state.review.version}</dd></div>
    </dl><p>Review every field against your retained draft below. This read does not claim that an uncertain write failed or succeeded.</p>
      <div className="menu-form-actions">{!state.review.archived && state.dialog !== 'create' && <button className="button-secondary" type="button" onClick={() => controller.rebase(owner)}>Keep draft and use reviewed version</button>}<button className="button-secondary" type="button" onClick={() => controller.useCurrent(owner)}>{state.dialog === 'create' ? 'Use confirmed creation result' : 'Use current state and close'}</button></div></>}
  </section>;
  return <section className={editing ? 'edit-page' : 'menu-page'} aria-labelledby="live-menu-title">
    <div className="page-header"><div><h2 id="live-menu-title">{editing ? 'Edit Your Menu' : 'Your Menu'}</h2><p className="menu-helper">Manage individual food items for your assigned restaurant. Archiving removes an item from the active menu.</p></div><div className="container1">
      <Link to={editing ? '/' : '/edit-menu'} className="button-link button-secondary">{editing ? 'Back to Menu' : 'Edit Menu'}</Link>
      <button id="menu-add" className="addFood" disabled={!state.selected || state.phase !== 'ready' || locked} onClick={() => controller.open('create', null, owner)}>Add food</button>
      <button className="button-secondary" onClick={controller.reload} disabled={!state.selected || state.phase === 'loading' || locked}>Refresh menu</button>
    </div></div>
    {state.restaurants.length > 1 && <div className="profile-restaurant-selection"><label htmlFor="menu-restaurant">Restaurant</label><select id="menu-restaurant" value={state.selected} disabled={locked} onChange={(event) => { handled.current = ''; setParams({}); controller.select(event.target.value, owner); }}><option value="" disabled>Choose an approved restaurant</option>{state.restaurants.map((entry) => <option key={entry.restaurantId} value={entry.restaurantId}>{entry.restaurantName}</option>)}</select><p className="menu-helper">Finish or cancel an edit before switching restaurants. This selection does not affect the student demo catalog or cart.</p></div>}
    {!state.restaurants.length ? <div className="menu-state"><h3>No approved restaurant membership</h3><p>Menu access needs an approved staff membership and restaurant. Public signup cannot grant this access.</p><button className="button-secondary" onClick={reloadAccess}>Refresh restaurant access</button></div>
      : !state.selected ? <div className="menu-state"><h3>Select a restaurant</h3><p>Choose the assigned restaurant whose menu you want to manage.</p></div> : null}
    <p className="menu-success" role="status">{state.success}</p>
    {state.suspended && <section className="menu-feedback" aria-labelledby="menu-unresolved-title"><h3 id="menu-unresolved-title">Unresolved creation</h3><p>The draft and operation key are kept in memory. A full refresh loses this recovery key; check the current menu before starting a new creation. Other menu writes stay blocked until you resolve this result.</p><button id="menu-resume" type="button" className="button-secondary" onClick={() => controller.resume(owner)}>Resume creation check</button></section>}
    {state.phase === 'loading' && <p className="menu-state" role="status">{state.items.length ? 'Refreshing your menu…' : 'Loading your menu…'}</p>}
    {state.error && !state.dialog && <div className="menu-feedback menu-feedback-error" role="alert"><p>{state.error}</p>{state.items.length > 0 && <p>Showing the last confirmed menu.</p>}<button className="button-secondary" onClick={controller.reload} disabled={state.phase === 'loading'}>Retry loading menu</button></div>}
    {state.phase === 'ready' && !state.items.length && <div className="menu-state"><h3>{editing ? 'No food to edit yet' : 'Your menu is empty'}</h3><p>Add a food item to this restaurant to get started. Student browsing remains a separate demo.</p></div>}
    {editing && state.items.length > 0 && <section className="form-section menu-selection"><h3>Select food to edit</h3><label htmlFor="live-food-selection">Food item</label><select id="live-food-selection" value={selectedItem ? requested : ''} disabled={locked} onChange={(event) => { handled.current = event.target.value; setParams({ item: event.target.value }); controller.open('edit', event.target.value, owner); }}><option value="" disabled>Choose a food item</option>{state.items.map((item) => <option key={item.id} value={item.id}>{item.name} · {formatMenuETB(item.priceMinor)} · ID {item.id}</option>)}</select><p className="menu-helper">Stable IDs distinguish items, including foods with the same name.</p>{selectedItem && <button id="menu-edit-selected" type="button" className="button-secondary" disabled={locked || state.phase !== 'ready'} onClick={() => controller.open('edit', selectedItem.id, owner)}>Edit selected food</button>}{requested && !selectedItem && state.phase === 'ready' && <p className="error-text" role="alert">This item is not in the active menu. It may have been archived or belong to another restaurant.</p>}</section>}
    <div className="menu-category">{state.items.map((item) => <article key={item.id} className="menu-item"><FoodImage src={item.image} name={item.name} /><div className="food-details"><h3>{item.name}</h3><p>{item.description}</p><p className="menu-helper">{item.isAvailable ? 'Available' : 'Unavailable'} · Version {item.version}</p></div><div className="menu-item-actions"><p className="price">{formatMenuETB(item.priceMinor)}</p><div className="menu-card-buttons"><button id={`menu-edit-${item.id}`} className="button-secondary" aria-label={`Edit ${item.name}`} disabled={locked || state.phase !== 'ready'} onClick={() => controller.open('edit', item.id, owner)}>Edit</button><button id={`menu-archive-${item.id}`} className="removeFood" aria-label={`Archive ${item.name}`} disabled={locked || state.phase !== 'ready'} onClick={() => controller.open('archive', item.id, owner)}>Archive</button></div></div></article>)}</div>
    {state.dialog && !state.suspended && <MenuDialog title={state.dialog === 'create' ? 'Add food' : state.dialog === 'edit' ? 'Edit food' : 'Archive food?'} onDismiss={() => controller.cancel(owner)} busy={state.saving}
      returnFocusSelector={state.dialog === 'create' ? '#menu-resume, #menu-add' : state.dialog === 'archive' ? `#menu-archive-${state.base.id}, #menu-add` : editing ? '#live-food-selection' : `#menu-edit-${state.base.id}`} fallbackFocusSelector="#menu-add">
      {state.dialog === 'archive' ? <div className="menu-remove-confirmation"><p>Archive <strong>{state.base.name}</strong>? It will leave the active menu. Its stored record remains; restoring items is not supported in this milestone.</p>{state.error && <p className="menu-feedback menu-feedback-error" role="alert">{state.error}</p>}{recovery}<div className="menu-form-actions"><button type="button" className="button-secondary" data-initial-focus disabled={state.saving} onClick={() => controller.cancel(owner)}>Keep item</button><button type="button" className="button-danger" disabled={state.saving || state.blocked || state.reviewing} onClick={() => controller.save(owner)}>{state.saving ? 'Archiving…' : 'Archive item'}</button></div><p role="status">{state.saving ? 'Archiving this item. Please wait.' : ''}</p></div>
        : <MenuForm initialItem={state.base} values={state.draft} onValuesChange={(values) => controller.edit(values, owner)} onSave={() => controller.save(owner)} onCancel={() => controller.cancel(owner)} saving={state.saving} error={state.error}
          validate={validateMenuDraft} limits={MENU_LIMITS} showAvailability saveBlocked={state.blocked || state.reviewing} fieldsLocked={state.dialog === 'create' && state.attempted} recovery={recovery} />}
    </MenuDialog>}
  </section>;
};
LiveMenu.propTypes = { controller: () => null, owner: () => null, editing: () => null, reloadAccess: () => null };
const RestaurantMenuRoute = ({ editing = false }) => {
  const { identity, isolated, reload } = useIdentity();
  const controller = useContext(RestaurantMenuContext);
  useEffect(() => { if (!isolated) controller.enter(); return () => controller.leave(); }, [controller, isolated]);
  return <AccessGate area="merchant" operation="menu">{isolated ? editing ? <EditMenuPage /> : <MenuPage /> : <LiveMenu controller={controller} owner={menuOwnerKey(identity)} editing={editing} reloadAccess={reload} />}</AccessGate>;
};
RestaurantMenuRoute.propTypes = { editing: () => null };
export default RestaurantMenuRoute;
