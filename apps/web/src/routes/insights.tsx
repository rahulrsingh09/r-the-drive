import { createRoute, redirect } from '@tanstack/react-router';
import { z } from 'zod';
import { rootRoute } from './__root';
import { ProtectedRoute } from '../components/layout/ProtectedRoute';
import { InsightsHub } from '../features/insights/InsightsHub';
import { isInsightTab } from '../features/insights/insightTabs';

const insightsParentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/insights',
});

/** "/insights" is the start page. "/insights?tab=efficiency" (the Now cards and older links) opens that page. */
const insightsIndexRoute = createRoute({
  getParentRoute: () => insightsParentRoute,
  path: '/',
  validateSearch: z.object({ tab: z.string().optional().catch(undefined) }),
  beforeLoad: ({ search }) => {
    if (isInsightTab(search.tab)) throw redirect({ to: '/insights/$tab', params: { tab: search.tab }, replace: true });
  },
  component: function InsightsPage() {
    return <ProtectedRoute><InsightsHub /></ProtectedRoute>;
  },
});

/** "/insights/cost", "/insights/charging", "/insights/battery", "/insights/efficiency", "/insights/parked", "/insights/lifetime". */
export const insightsTabRoute = createRoute({
  getParentRoute: () => insightsParentRoute,
  path: '$tab',
  beforeLoad: ({ params }) => {
    if (!isInsightTab(params.tab)) throw redirect({ to: '/insights', replace: true });
  },
  component: function InsightsTabPage() {
    const { tab } = insightsTabRoute.useParams();
    return <ProtectedRoute><InsightsHub tab={isInsightTab(tab) ? tab : null} /></ProtectedRoute>;
  },
});

export const insightsRoute = insightsParentRoute.addChildren([insightsIndexRoute, insightsTabRoute]);
