import { useEffect, useMemo } from 'react';
import { useIdentity } from './IdentityContext.js';
import { RestaurantMenuContext } from './RestaurantMenuContext.js';
import { createRestaurantMenuState } from '../utils/restaurantMenuState.js';
import { RESTAURANT_MENU_CLIENT } from '../utils/restaurantMenuClient.js';
const RestaurantMenuProvider = ({ children }) => {
  const { identity, reload, isolated } = useIdentity();
  const controller = useMemo(() => createRestaurantMenuState(RESTAURANT_MENU_CLIENT, { onAccessError: reload }), [reload]);
  useEffect(() => { if (!isolated) controller.identify(identity); }, [controller, identity, isolated]);
  useEffect(() => () => controller.dispose(), [controller]);
  return <RestaurantMenuContext.Provider value={controller}>{children}</RestaurantMenuContext.Provider>;
};
RestaurantMenuProvider.propTypes = { children: (props) => props.children == null ? new Error('Menu provider children required.') : null };
export default RestaurantMenuProvider;
