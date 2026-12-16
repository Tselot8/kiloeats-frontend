import { useEffect, useId, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CAMPUSES, findCampus } from '../utils/studentBrowsing.js';
import { useIdentity } from '../context/IdentityContext.js';
import { useBrowsingService } from '../hooks/useStudentBrowsing.js';
import { publicCatalogFailure } from '../utils/publicBrowsing.js';

export const StudentDemoNotice = () => {
  const { isolated } = useIdentity();
  if (!isolated) return <aside className="student-demo-notice" aria-label="Catalog browsing information"><span className="student-demo-badge">Catalog browsing</span><div><p><strong>Current restaurant catalog.</strong> Only approved restaurants serving the selected campus are listed. Adding food prepares a cart; it does not place an order.</p><p>Verified students can review explicitly configured delivery quotes and submit an order for cash on delivery in ETB. Restaurants handle delivery and cash collection; merchant processing is not connected yet. Distance measurement and pricing bands remain undecided.</p></div></aside>;
  return (
  <aside className="student-demo-notice" aria-label="Demo browsing information">
    <span className="student-demo-badge">Demo browsing</span>
    <div>
      <p><strong>Sample restaurants and menus.</strong> These are synthetic examples, not real partners. Live ordering and delivery are not available.</p>
      <p>Planned delivery is restaurant-managed, with cash on delivery in ETB. Distance-based fees will be strictly below 100 ETB; exact fees are not set.</p>
      <p>Food photographs are illustrative examples, not photos of real restaurant partners. <a href="/food-photo-credits.html">Photo credits and licenses</a>.</p>
    </div>
  </aside>
  );
};

export const CampusSelect = ({ selectRef }) => {
  const [params, setParams] = useSearchParams();
  const { isolated } = useIdentity();
  const service = useBrowsingService();
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState({ status: 'loading', campuses: [] });
  useEffect(() => {
    if (isolated) return;
    const controller = new AbortController(); setResult({ status: 'loading', campuses: [] });
    service.listCampuses({ signal: controller.signal }).then(campuses => { if (!controller.signal.aborted) setResult({ status: 'ready', campuses }); })
      .catch(error => { if (!controller.signal.aborted) setResult({ status: 'error', campuses: [], error }); });
    return () => controller.abort();
  }, [service, isolated, attempt]);
  const campuses = isolated ? CAMPUSES : result.campuses;
  const id = useId();
  const rawCampus = params.get('campus') || '';
  const campus = findCampus(rawCampus);
  const invalid = Boolean(rawCampus && !campus);
  return (
    <div className="student-campus-panel">
      <div><label htmlFor={`${id}-campus`}>Your campus</label><p id={`${id}-help`}>{isolated ? 'Choose where you’d like to browse sample menus.' : 'Choose where you’d like to browse current menus.'}</p></div>
      <div className="student-campus-control">
        <select ref={selectRef} id={`${id}-campus`} name="campus" value={campus?.id || ''} disabled={!isolated && result.status !== 'ready'} aria-invalid={invalid} aria-describedby={`${id}-help${invalid ? ` ${id}-error` : ''}`}
          onChange={(event) => { const next = new URLSearchParams(params); next.set('campus', event.target.value); setParams(next); }}>
          <option value="" disabled>Choose your campus</option>
          {!isolated && campus && !campuses.some(entry => entry.id === campus.id) && <option value={campus.id} disabled>{campus.name}</option>}
          {campuses.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
        {invalid && <p id={`${id}-error`} className="error-text" role="alert">This campus isn’t supported. Choose one of the four campuses above.</p>}
        {!isolated && result.status === 'loading' && <p role="status">Loading supported campuses…</p>}
        {!isolated && result.status === 'error' && <div className="error-text" role="alert"><p>{publicCatalogFailure(result.error)}</p><button type="button" className="button-secondary" onClick={() => retry(value => value + 1)}>Retry loading campuses</button></div>}
        {!isolated && result.status === 'ready' && campuses.length === 0 && <p role="status">No campuses are configured for browsing.</p>}
      </div>
    </div>
  );
};

CampusSelect.propTypes = {
  selectRef: (props) => props.selectRef != null && typeof props.selectRef !== 'object' ? new Error('Campus selection requires an element ref.') : null,
};

export const CampusCoverage = ({ campusIds }) => {
  const { isolated } = useIdentity();
  return <div className="student-coverage"><span>{isolated ? 'Sample campus coverage' : 'Campus coverage'}</span><ul aria-label="Supported campuses">
    {campusIds.map((id) => <li key={id}>{findCampus(id)?.name || 'Unknown campus'}</li>)}
  </ul></div>;
};

CampusCoverage.propTypes = {
  campusIds: (props) => !Array.isArray(props.campusIds) ? new Error('Campus coverage requires campus IDs.') : null,
};
