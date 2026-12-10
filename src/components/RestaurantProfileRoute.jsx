import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useIdentity } from '../context/IdentityContext.js';
import AccessGate from './AccessGate.jsx';
import ProfilePage from './ProfilePage.jsx';
import ProfileForm from './ProfileForm.jsx';
import MenuDialog from './MenuDialog.jsx';
import { PROFILE_FIELDS } from '../utils/profile.js';
import { PROFILE_LIMITS, validateRestaurantProfile } from '../../shared/restaurantProfile.js';
import { RESTAURANT_PROFILE_CLIENT } from '../utils/restaurantProfileClient.js';
import { createRestaurantProfileState, profileOwnerKey } from '../utils/restaurantProfileState.js';

const LiveProfile = ({ controller, owner, onRefreshAccess }) => {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  if (state.owner !== owner) return <p className="menu-state" role="status">Checking restaurant profile access…</p>;
  const { profile, draft, selected, restaurants } = state;
  const initials = profile?.name.split(/\s+/).slice(0, 2).map((word) => [...word][0]).join('').toUpperCase() || 'R';
  const recovery = state.blocked && <section className="profile-conflict" aria-labelledby="profile-review-title">
    <h3 id="profile-review-title">Review the current server profile</h3>
    <p>Your draft stays unchanged. This check only reads; it will not repeat the save.</p>
    <button type="button" className="button-secondary" disabled={state.reviewing || state.saving} onClick={controller.review}>{state.reviewing ? 'Loading current profile…' : 'Load current profile for review'}</button>
    {state.review && <><dl className="profile-details">{PROFILE_FIELDS.map(({ key, label }) => <div key={key} className="profile-detail"><dt>{label}</dt><dd><strong>Current:</strong> {state.review[key] || 'Not provided'}<br /><strong>Your draft:</strong> {draft[key]}</dd></div>)}</dl>
      <p>Current version: {state.review.version}. Using it will not save anything. Review every field before a new write.</p>
      <div className="menu-form-actions"><button type="button" className="button-secondary" onClick={() => controller.rebase(owner)}>Keep draft and use reviewed version</button><button type="button" className="button-secondary" onClick={() => controller.useCurrent(owner)}>Discard draft and use current profile</button></div></>}
  </section>;
  return <section className="profile-page" aria-labelledby="profile-heading">
    <div className="page-header"><div><h2 id="profile-heading">Profile</h2><p className="menu-helper">Manage restaurant contact and service details.</p></div><div className="profile-page-actions">
      <button id="profile-refresh" className="button-secondary" onClick={controller.reload} disabled={!selected || state.phase === 'loading' || Boolean(draft) || state.saving}>{state.phase === 'loading' ? 'Loading…' : 'Refresh profile'}</button>
      {profile && <button id="profile-edit" className="edit-profile-button" onClick={() => controller.open(owner)} disabled={state.phase !== 'ready' || state.saving}>Edit profile</button>}
    </div></div>
    {restaurants.length > 1 && <div className="profile-restaurant-selection"><label htmlFor="profile-restaurant">Restaurant</label><select id="profile-restaurant" value={selected} disabled={Boolean(draft) || state.saving} onChange={(event) => controller.select(event.target.value, owner)}><option value="" disabled>Choose an approved restaurant</option>{restaurants.map((entry) => <option key={entry.restaurantId} value={entry.restaurantId}>{entry.restaurantName}</option>)}</select><p className="menu-helper">Your choice applies only to this profile. Finish or cancel an edit before switching restaurants.</p></div>}
    {!restaurants.length ? <div className="menu-state"><h3>No approved restaurant membership</h3><p>Profile access requires both an approved staff membership and an approved restaurant. Ask the platform to arrange access; public signup cannot grant it.</p><button type="button" className="button-secondary" onClick={onRefreshAccess}>Refresh restaurant access</button></div>
      : !selected ? <div className="menu-state"><h3>Select a restaurant</h3><p>Choose which assigned restaurant profile to open. No restaurant is selected automatically when several are available.</p></div> : null}
    <p className="profile-success" role="status">{state.success}</p>
    {state.phase === 'loading' && <p className="menu-state" role="status">{profile ? 'Refreshing restaurant profile…' : 'Loading restaurant profile…'}</p>}
    {state.error && !draft && <div className="menu-feedback menu-feedback-error" role="alert"><p>{state.error}</p>{profile && <p>Showing the last loaded profile.</p>}<button className="button-secondary" onClick={controller.reload} disabled={state.phase === 'loading'}>Retry loading profile</button></div>}
    {state.phase === 'missing' && <div className="menu-state"><h3>Restaurant profile unavailable</h3><p>No current profile could be found. Refresh to check again.</p></div>}
    {profile && <section className="profile-overview" aria-label="Restaurant details"><div className="profile-identity"><span className="profile-avatar" aria-hidden="true">{initials}</span><div><p className="profile-eyebrow">Restaurant</p><h3>{profile.name}</h3></div></div>
      <dl className="profile-details">{PROFILE_FIELDS.filter(({ key }) => key !== 'name').map(({ key, label }) => <div className="profile-detail" key={key}><dt>{label}</dt><dd>{profile[key] || <span className="profile-missing">Not provided</span>}</dd></div>)}</dl><p className="menu-helper">Profile version {profile.version}. Changes appear only after a confirmed save or a deliberate current-profile review.</p>
    </section>}
    {draft && <MenuDialog title="Edit restaurant profile" onDismiss={() => controller.cancel(owner)} busy={state.saving} fallbackFocusSelector="#profile-edit, #profile-refresh" returnFocusSelector="#profile-edit">
      <ProfileForm original={state.base} values={draft} onValuesChange={(values) => controller.edit(values, owner)} validate={validateRestaurantProfile} limits={PROFILE_LIMITS}
        onSave={() => controller.save(owner)} onCancel={() => controller.cancel(owner)} saving={state.saving} saveBlocked={state.blocked || state.reviewing} error={state.error} recovery={recovery} />
    </MenuDialog>}
  </section>;
};
LiveProfile.propTypes = { controller: (props) => !props.controller ? new Error('Profile controller required.') : null, owner: () => null,
  onRefreshAccess: (props) => typeof props.onRefreshAccess !== 'function' ? new Error('Access refresh required.') : null };

const RestaurantProfileRoute = () => {
  const { identity, reload, isolated } = useIdentity();
  const controller = useMemo(() => createRestaurantProfileState(RESTAURANT_PROFILE_CLIENT, { onAccessError: reload }), [reload]);
  useEffect(() => { if (!isolated) controller.identify(identity); }, [controller, identity, isolated]);
  useEffect(() => () => controller.dispose(), [controller]);
  return <AccessGate area="merchant" operation="profile">{isolated ? <ProfilePage /> : <LiveProfile controller={controller} owner={profileOwnerKey(identity)} onRefreshAccess={reload} />}</AccessGate>;
};
export default RestaurantProfileRoute;
