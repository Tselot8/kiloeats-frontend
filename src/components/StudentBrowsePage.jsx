import { useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useStudentBrowsing } from '../hooks/useStudentBrowsing.js';
import { findCampus, restaurantPath } from '../utils/studentBrowsing.js';
import { CampusCoverage, CampusSelect } from './StudentBrowsingShared.jsx';
import StudentBrowseStory from './StudentBrowseStory.jsx';
import FoodImage from './FoodImage.jsx';
import campusFood from '../images/ethiopian/beyainatu-photo.jpg';
import { useIdentity } from '../context/IdentityContext.js';
import { publicCatalogFailure } from '../utils/publicBrowsing.js';

const StudentBrowsePage = ({ service }) => {
  const { isolated } = useIdentity();
  const [params] = useSearchParams();
  const campusId = params.get('campus') || '';
  const campus = findCampus(campusId);
  const resultsHeadingRef = useRef(null);
  const { status, data: restaurants, retry, error } = useStudentBrowsing('restaurants', campusId, undefined, service);
  return (
    <section className="student-page student-discovery-page" aria-labelledby="student-browse-title">
      <div className="student-browse-intro"><div className="student-page-heading"><p className="auth-eyebrow">Meals around campus</p><h2 id="student-browse-title"><span>Find your</span>{' '}<span>next</span>{' '}<span>study</span>{' '}<span>break</span></h2><CampusSelect /></div><figure className="student-editorial-photo"><img src={campusFood} alt="" /><figcaption>Beyainatu · Dawityirga · CC BY-SA 4.0</figcaption></figure></div>
      {!campus && <div className="menu-state"><h3>{campusId ? 'Choose a supported campus' : 'Start with your campus'}</h3><p>{isolated ? 'Select a campus above to discover its demo restaurants.' : 'Select a campus above to discover approved restaurants serving it.'}</p></div>}
      {campus && <>
        <div className="student-results-heading"><h3 ref={resultsHeadingRef} tabIndex={-1}>Restaurants for {campus.name}</h3><p role="status">{status === 'loading' ? isolated ? 'Loading sample restaurants…' : 'Loading restaurants…' : status === 'ready' ? `${restaurants.length} ${isolated ? 'demo ' : ''}restaurant${restaurants.length === 1 ? '' : 's'}` : ''}</p></div>
        {status === 'error' && <div className="menu-feedback menu-feedback-error" role="alert"><p>{isolated ? 'Demo restaurants couldn’t be loaded. No restaurant availability has been confirmed.' : publicCatalogFailure(error)}</p><button className="button-secondary" onClick={() => { resultsHeadingRef.current?.focus(); retry(); }}>Retry loading restaurants</button></div>}
        {status === 'ready' && (restaurants.length === 0 ? <div className="menu-state"><h3>{isolated ? 'No demo restaurants for this campus yet' : 'No approved restaurants serving this campus yet'}</h3><p>{isolated ? 'Choose another campus to explore the sample menus.' : 'Choose another campus or check again later. No restaurant availability has been invented.'}</p></div> : <div className="student-restaurant-grid">
          {restaurants.map((restaurant) => <article className="student-restaurant-card" key={restaurant.id}>
            <div className="student-restaurant-visual"><FoodImage src={restaurant.image} name={restaurant.name} illustrationId={restaurant.id} />
              <div className="student-restaurant-card-body"><h4>{restaurant.name}</h4><p>{restaurant.description}</p></div></div>
            <div className="student-restaurant-details"><CampusCoverage campusIds={restaurant.campusIds} />
              <Link className="button-link button-secondary" to={restaurantPath(restaurant.id, campus.id)} aria-label={`${isolated ? 'View sample menu' : 'View menu'} for ${restaurant.name}`}>{isolated ? 'View sample menu' : 'View menu'} <span aria-hidden="true">→</span></Link>
            </div>
          </article>)}
        </div>)}
      </>}
      <p className="student-browsing-caption">{isolated ? 'Explore sample kitchens and cafés serving your campus.' : 'Explore the configured campus catalog. Checkout, ordering and delivery are unavailable.'}</p>
      <StudentBrowseStory />
    </section>
  );
};

StudentBrowsePage.propTypes = {
  service: (props) => props.service != null && typeof props.service.listRestaurants !== 'function' ? new Error('Browsing requires a read service.') : null,
};

export default StudentBrowsePage;
