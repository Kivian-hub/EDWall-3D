export const SNAPSHOT_NEIGHBORHOOD_LIMIT = 'SNAPSHOT_NEIGHBORHOOD_LIMIT';

// Load every object inside a report cube after the normal budget path reported a shortfall.
// All limits are checked before any geometry is loaded, then temporary ids are handed to the caller for cleanup.
export async function fillAllNeighborhood({ viewer, matches, box, isCurrent = () => true, addTemporary = () => {} }) {
  const plans = [];
  for (const match of matches) {
    const plan = await viewer.reportNeighborhood(match.session, box, match.ids, true);
    if (!isCurrent()) return { total: 0, cancelled: true };
    if (match.session.loadedTriangles + plan.triangles > match.session.branchCap) {
      const error = new Error('The layer geometry limit is exceeded. Reduce the cube or turn off unused branches.');
      error.code = SNAPSHOT_NEIGHBORHOOD_LIMIT;
      throw error;
    }
    plans.push({ match, plan });
  }
  let total = 0;
  for (const { match, plan } of plans) {
    if (!plan.batches.length) { total += plan.total; continue; }
    addTemporary({ session: match.session, ids: plan.batches.flat() });
    await viewer.fillReportCube(match.session, box, true, isCurrent, () => {});
    if (!isCurrent()) return { total, cancelled: true };
    total += plan.total;
  }
  return { total, cancelled: false };
}
