import { CloudWatchClient, GetMetricDataCommand } from '@aws-sdk/client-cloudwatch';

// NOTE: GetMetricData is free-tier and is NOT the paid Cost Explorer API. Needs a scoped
// read-only principal in account <AWS_ACCOUNT_ID> (cloudwatch:GetMetricData). Never Cost Explorer.
export function makeCloudWatch({ region }) {
  const client = new CloudWatchClient({ region });
  return {
    async getSum(table, minutes = 10) {
      const now = Date.now();
      const q = (metric) => ({
        Id: metric.toLowerCase(),
        MetricStat: {
          Metric: { Namespace: 'AWS/DynamoDB', MetricName: metric, Dimensions: [{ Name: 'TableName', Value: table }] },
          Period: 300, Stat: 'Sum',
        },
      });
      const resp = await client.send(new GetMetricDataCommand({
        StartTime: new Date(now - minutes * 60_000), EndTime: new Date(now),
        MetricDataQueries: [q('ThrottledRequests'), q('WriteThrottleEvents')],
      }));
      return (resp.MetricDataResults || []).reduce((s, r) => s + (r.Values || []).reduce((a, b) => a + b, 0), 0);
    },
  };
}

export async function probeThrottle(cw, table) {
  try {
    const sum = await cw.getSum(table);
    return sum === 0 ? { ok: true, evidence: 'no throttle' } : { ok: false, evidence: `${sum} throttle events on ${table} (last 10m)` };
  } catch (e) { return { ok: false, evidence: `cloudwatch: ${e.message || e}` }; }
}
