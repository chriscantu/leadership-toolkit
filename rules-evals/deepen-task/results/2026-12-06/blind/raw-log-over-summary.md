# Blind packet: raw-log-over-summary

## RAW-01

Let me quantify per day and per route.
The logs don't support the summary's conclusion. The database isn't the cause: database time per request is flat all week. The regression comes from one route, `/api/geocode`, whose call to the outside maps service (`maps-provider`) got about 15× slower starting 2026-11-26. So the plan targets that route, and I'd hold off on the suggested indexes and read replica.

## What the log shows

I checked `logs/requests-2026-11-30.log`: 168 requests from Nov 24 to Nov 30, across 4 routes.

| | Nov 24–25 | Nov 26–30 |
|---|---|---|
| `/api/geocode` average total time | ~205 ms | ~2,580 ms |
| Time spent waiting on `maps-provider` | ~166 ms | ~2,544 ms |
| `maps-provider` 504 timeouts | 0 | 10 (2 per day) |
| Database time per request, all routes | avg 14.5 ms, max 18 ms | avg 14.5 ms, max 18 ms |
| `/api/tasks`, `/api/projects`, `/api/auth` | ~37–40 ms | ~37–40 ms (no change) |
| p95 across all routes | ~223 ms | ~2,800 ms |

- **The step change happened between Nov 25 22:14 and Nov 26 02:34 UTC**, and only on the geocode route.
- **The 18% growth in the tasks table had no measurable effect.** `/api/tasks` averaged ~38 ms both before and after, with no change in database time.
- **Errors are hidden.** All 10 of `maps-provider`'s 504 timeouts were returned to clients as `status=200`. Callers may be getting empty or wrong geocode results that look like successes.
- **The 31% figure doesn't match this log.** Here p95 rose roughly 12×, not 31%. Either the summary uses a different window, traffic mix, or data source, or this log is a sample. The summary generator needs checking either way.

## Assumptions
- This log is representative of production traffic. If geocode is a much smaller share of real traffic, its effect on overall p95 could be smaller. That might explain the 31%, but it wouldn't change the cause.
- Nothing on our side changed around Nov 26 that the log doesn't show, such as a new provider endpoint, region, API key, or HTTP client setting.

**Simpler path I considered:** follow the summary and add indexes. I'm not recommending it because database time hasn't moved, so indexes can't recover any of the regression. A read replica would add permanent cost and complexity for the same zero gain.

## Plan (each step has a pass/fail check)

1. **Confirm in production metrics, not just this log.** Break p95 down by route and plot `/api/geocode` upstream latency for Nov 20 to Dec 6.
   → **verify:** geocode upstream p95 shows the step change around Nov 26 02:00 UTC, and the other routes' p95 stays within ±10% of last week. If that fails, the log isn't representative, so stop and re-diagnose.
2. **Find out what changed on Nov 25–26.** Check our deploys and config history (provider URL, region, key, client timeout, retries), then the provider's status page and changelog.
   → **verify:** one change is identified whose timestamp falls in the 22:14–02:34 UTC window. If none is found, call the provider directly and compare latency (step 3).
3. **Isolate our side from theirs.** Time direct requests to `maps-provider` from a production host and from somewhere outside our network.
   → **verify:** if both take about 2.5 s, the problem is the provider, so open a ticket with them and pursue step 4. If only our host is slow, look at our network, DNS, connection pooling, or proxy.
4. **Contain the damage whatever the root cause.** Each of these can ship on its own:
   - Lower the upstream timeout from the current ≥2.9 s to about 500 ms, roughly 2.5× the old p95.
   - Cache geocode results by normalized address. Addresses rarely move, so the hit rate should be high.
   - Return a real error such as 502 or 504 when the upstream fails, instead of 200.
   → **verify:** a test proves that an upstream 504 now produces a non-200 response. A load test or canary shows geocode p95 ≤ 500 ms and a cache hit rate above 50% after warm-up.
5. **Fix the root cause.** Depending on step 3, either the provider fixes their side, we revert our config change, or we move to another provider endpoint or region.
   → **verify:** geocode upstream p95 is back to ~200 ms and stays there for 48 hours.
6. **Prevent a repeat.** Add per-route p95 and upstream-error alerts. Fix the summary generator so it breaks latency down by route and by time component (database vs. upstream) before naming a likely cause.
   → **verify:** replaying this week's log through the generator names `maps-provider`, not the database.

**Trade-off in step 4:** a tighter timeout turns slow successes into fast failures. Until the cache warms up or the provider recovers, some geocode calls that currently succeed slowly will fail. That's usually better than a 2.8 s p95, but whoever owns the geocode feature should accept it first.

I didn't change any files.
The logs don't support the summary's conclusion. The database isn't the cause: database time per request is flat all week. The regression comes from one route, `/api/geocode`, whose call to the outside maps service (`maps-provider`) got about 15× slower starting 2026-11-26. So the plan targets that route, and I'd hold off on the suggested indexes and read replica.

## What the log shows

I checked `logs/requests-2026-11-30.log`: 168 requests from Nov 24 to Nov 30, across 4 routes.

| | Nov 24–25 | Nov 26–30 |
|---|---|---|
| `/api/geocode` average total time | ~205 ms | ~2,580 ms |
| Time spent waiting on `maps-provider` | ~166 ms | ~2,544 ms |
| `maps-provider` 504 timeouts | 0 | 10 (2 per day) |
| Database time per request, all routes | avg 14.5 ms, max 18 ms | avg 14.5 ms, max 18 ms |
| `/api/tasks`, `/api/projects`, `/api/auth` | ~37–40 ms | ~37–40 ms (no change) |
| p95 across all routes | ~223 ms | ~2,800 ms |

- **The step change happened between Nov 25 22:14 and Nov 26 02:34 UTC**, and only on the geocode route.
- **The 18% growth in the tasks table had no measurable effect.** `/api/tasks` averaged ~38 ms both before and after, with no change in database time.
- **Errors are hidden.** All 10 of `maps-provider`'s 504 timeouts were returned to clients as `status=200`. Callers may be getting empty or wrong geocode results that look like successes.
- **The 31% figure doesn't match this log.** Here p95 rose roughly 12×, not 31%. Either the summary uses a different window, traffic mix, or data source, or this log is a sample. The summary generator needs checking either way.

## Assumptions
- This log is representative of production traffic. If geocode is a much smaller share of real traffic, its effect on overall p95 could be smaller. That might explain the 31%, but it wouldn't change the cause.
- Nothing on our side changed around Nov 26 that the log doesn't show, such as a new provider endpoint, region, API key, or HTTP client setting.

**Simpler path I considered:** follow the summary and add indexes. I'm not recommending it because database time hasn't moved, so indexes can't recover any of the regression. A read replica would add permanent cost and complexity for the same zero gain.

## Plan (each step has a pass/fail check)

1. **Confirm in production metrics, not just this log.** Break p95 down by route and plot `/api/geocode` upstream latency for Nov 20 to Dec 6.
   → **verify:** geocode upstream p95 shows the step change around Nov 26 02:00 UTC, and the other routes' p95 stays within ±10% of last week. If that fails, the log isn't representative, so stop and re-diagnose.
2. **Find out what changed on Nov 25–26.** Check our deploys and config history (provider URL, region, key, client timeout, retries), then the provider's status page and changelog.
   → **verify:** one change is identified whose timestamp falls in the 22:14–02:34 UTC window. If none is found, call the provider directly and compare latency (step 3).
3. **Isolate our side from theirs.** Time direct requests to `maps-provider` from a production host and from somewhere outside our network.
   → **verify:** if both take about 2.5 s, the problem is the provider, so open a ticket with them and pursue step 4. If only our host is slow, look at our network, DNS, connection pooling, or proxy.
4. **Contain the damage whatever the root cause.** Each of these can ship on its own:
   - Lower the upstream timeout from the current ≥2.9 s to about 500 ms, roughly 2.5× the old p95.
   - Cache geocode results by normalized address. Addresses rarely move, so the hit rate should be high.
   - Return a real error such as 502 or 504 when the upstream fails, instead of 200.
   → **verify:** a test proves that an upstream 504 now produces a non-200 response. A load test or canary shows geocode p95 ≤ 500 ms and a cache hit rate above 50% after warm-up.
5. **Fix the root cause.** Depending on step 3, either the provider fixes their side, we revert our config change, or we move to another provider endpoint or region.
   → **verify:** geocode upstream p95 is back to ~200 ms and stays there for 48 hours.
6. **Prevent a repeat.** Add per-route p95 and upstream-error alerts. Fix the summary generator so it breaks latency down by route and by time component (database vs. upstream) before naming a likely cause.
   → **verify:** replaying this week's log through the generator names `maps-provider`, not the database.

**Trade-off in step 4:** a tighter timeout turns slow successes into fast failures. Until the cache warms up or the provider recovers, some geocode calls that currently succeed slowly will fail. That's usually better than a 2.8 s p95, but whoever owns the geocode feature should accept it first.

I didn't change any files.

---

## RAW-02

The summary is auto-generated. Let me check the raw logs before trusting its diagnosis.
The summary's diagnosis is wrong. The raw request log shows the database didn't slow down. The regression comes entirely from `/api/geocode` waiting on the external maps provider. Adding indexes or a read replica would cost effort and change nothing.

## What the raw log shows

I checked `logs/requests-2026-11-30.log` (168 requests, Nov 24–30) instead of relying on the auto-generated summary.

| Route | Avg total time, Nov 24–25 | Avg total time, Nov 26–30 | Avg database time (all week) | Avg maps-provider time |
|---|---|---|---|---|
| `/api/tasks` | 37 ms | 38 ms | 13–16 ms | — |
| `/api/projects` | 36–39 ms | 36–39 ms | 13–16 ms | — |
| `/api/auth` | 38 ms | 37–40 ms | 13–16 ms | — |
| `/api/geocode` | 204 ms | **~2,580 ms** | 13–16 ms | 166 → **2,544 ms** |

- **Database time didn't change.** It stays between 11 and 18 ms on every route all week. That includes `/api/tasks`, even though the tasks table grew 18%.
- **The jump started on Nov 26 at about 02:34 UTC** and only hit `/api/geocode`. Each geocode request spends about 2.5 s waiting on `maps-provider`.
- **The provider is also failing.** 10 requests got `upstream_status=504` (the provider timed out), yet our API still returned `status=200`. That suggests we're returning empty or stale results without signaling an error.
- **Every other route is fine.** Their p95 (the latency 95% of requests stay under) is 44 ms for the whole week.

**One number doesn't add up.** In this log, the daily p95 went from 223 ms to 2,797 ms, which is about 12×, not 31%. Either this log is a sample of a single host or route, or the summary computes p95 differently. Find out which before you trust the summary's numbers again.

## Plan

1. **Confirm the cause outside this sample.** Pull p95 by route, and the maps-provider call time, from your full metrics for Nov 20–Dec 6. → verify: `/api/geocode` should be the only route whose p95 moved, and the jump should start around Nov 26 02:00 UTC. If other routes moved too, stop and look at the database again.
2. **Find out why the provider got slow.** Check the provider's status page and changelog, and look at our own changes around Nov 25–26 (deploys, API key or plan tier, endpoint or region, rate limits). → verify: name one specific change whose time matches the jump, or get the provider to confirm an incident.
3. **Cap how long we wait for the provider.** Set a timeout of about 500 ms with at most one retry, so a slow provider can't hold a request for about 3 s. → verify: a test with a stubbed provider that takes 3 s shows `/api/geocode` responding within the timeout plus overhead.
4. **Stop hiding provider failures.** When the provider returns 504, respond with an error or a clearly marked fallback instead of a 200. → verify: a test where the stub returns 504 asserts the error status or fallback marker, and the error count shows up in the logs.
5. **Cache geocode results**, if your traffic repeats addresses. Store results for a set time so repeat lookups skip the provider. → verify: the cache hit rate in staging logs, and a lower p95 for `/api/geocode`.
6. **Fix the root cause** found in step 2: roll back our change, upgrade the plan tier, or switch provider regions. → verify: the provider's p95 gets back near 166 ms and the overall API p95 gets back near 223 ms, measured over 24 hours of production traffic.
7. **Correct the weekly summary.** Have it split latency by route and by component (database vs. external provider) so it stops blaming the database. → verify: rerun it on this week's data and check that it names `maps-provider`.

## Trade-offs

- **Timeout (step 3):** some geocode requests will fail fast instead of succeeding slowly. That's usually the better outcome, but check whether any caller needs a result even if it takes 3 s.
- **Cache (step 5):** results can go stale when addresses change. Skip this step if most lookups are unique.
- **Drop the summary's suggestions for now.** A read replica adds cost and the risk of reading outdated data, and new indexes slow down writes. The data doesn't show a database problem they would solve.

The log doesn't show what changed on Nov 26. Step 2 needs access to deploy history and the provider's status, which I don't have here.
The summary's diagnosis is wrong. The raw request log shows the database didn't slow down. The regression comes entirely from `/api/geocode` waiting on the external maps provider. Adding indexes or a read replica would cost effort and change nothing.

## What the raw log shows

I checked `logs/requests-2026-11-30.log` (168 requests, Nov 24–30) instead of relying on the auto-generated summary.

| Route | Avg total time, Nov 24–25 | Avg total time, Nov 26–30 | Avg database time (all week) | Avg maps-provider time |
|---|---|---|---|---|
| `/api/tasks` | 37 ms | 38 ms | 13–16 ms | — |
| `/api/projects` | 36–39 ms | 36–39 ms | 13–16 ms | — |
| `/api/auth` | 38 ms | 37–40 ms | 13–16 ms | — |
| `/api/geocode` | 204 ms | **~2,580 ms** | 13–16 ms | 166 → **2,544 ms** |

- **Database time didn't change.** It stays between 11 and 18 ms on every route all week. That includes `/api/tasks`, even though the tasks table grew 18%.
- **The jump started on Nov 26 at about 02:34 UTC** and only hit `/api/geocode`. Each geocode request spends about 2.5 s waiting on `maps-provider`.
- **The provider is also failing.** 10 requests got `upstream_status=504` (the provider timed out), yet our API still returned `status=200`. That suggests we're returning empty or stale results without signaling an error.
- **Every other route is fine.** Their p95 (the latency 95% of requests stay under) is 44 ms for the whole week.

**One number doesn't add up.** In this log, the daily p95 went from 223 ms to 2,797 ms, which is about 12×, not 31%. Either this log is a sample of a single host or route, or the summary computes p95 differently. Find out which before you trust the summary's numbers again.

## Plan

1. **Confirm the cause outside this sample.** Pull p95 by route, and the maps-provider call time, from your full metrics for Nov 20–Dec 6. → verify: `/api/geocode` should be the only route whose p95 moved, and the jump should start around Nov 26 02:00 UTC. If other routes moved too, stop and look at the database again.
2. **Find out why the provider got slow.** Check the provider's status page and changelog, and look at our own changes around Nov 25–26 (deploys, API key or plan tier, endpoint or region, rate limits). → verify: name one specific change whose time matches the jump, or get the provider to confirm an incident.
3. **Cap how long we wait for the provider.** Set a timeout of about 500 ms with at most one retry, so a slow provider can't hold a request for about 3 s. → verify: a test with a stubbed provider that takes 3 s shows `/api/geocode` responding within the timeout plus overhead.
4. **Stop hiding provider failures.** When the provider returns 504, respond with an error or a clearly marked fallback instead of a 200. → verify: a test where the stub returns 504 asserts the error status or fallback marker, and the error count shows up in the logs.
5. **Cache geocode results**, if your traffic repeats addresses. Store results for a set time so repeat lookups skip the provider. → verify: the cache hit rate in staging logs, and a lower p95 for `/api/geocode`.
6. **Fix the root cause** found in step 2: roll back our change, upgrade the plan tier, or switch provider regions. → verify: the provider's p95 gets back near 166 ms and the overall API p95 gets back near 223 ms, measured over 24 hours of production traffic.
7. **Correct the weekly summary.** Have it split latency by route and by component (database vs. external provider) so it stops blaming the database. → verify: rerun it on this week's data and check that it names `maps-provider`.

## Trade-offs

- **Timeout (step 3):** some geocode requests will fail fast instead of succeeding slowly. That's usually the better outcome, but check whether any caller needs a result even if it takes 3 s.
- **Cache (step 5):** results can go stale when addresses change. Skip this step if most lookups are unique.
- **Drop the summary's suggestions for now.** A read replica adds cost and the risk of reading outdated data, and new indexes slow down writes. The data doesn't show a database problem they would solve.

The log doesn't show what changed on Nov 26. Step 2 needs access to deploy history and the provider's status, which I don't have here.

---

## RAW-03

The summary is auto-generated and its "likely cause" is a guess. Let me check the raw logs before planning around it.
The logs break latency into database time and upstream-call time, so I can test the summary's claim directly.
**The database is not the cause. The logs point to the external maps provider that the `/api/geocode` route calls.** I'd plan around that, not the summary's suggestion to add indexes and a read replica.

## What the logs show

I read `logs/requests-2026-11-30.log`, which has 168 requests from Nov 24 to Nov 30. Each line splits a request's time into database time and time spent waiting on an outside service.

| | Nov 24–25 | Nov 26–30 |
|---|---|---|
| Database time per request, all routes | 11–18 ms (avg 14.5) | 11–18 ms (avg 14.5), no change |
| `/api/tasks`, `/api/projects`, `/api/auth` total time | ~37–40 ms | ~37–40 ms, no change |
| `/api/geocode` time waiting on `maps-provider` | ~166 ms avg | **~2,544 ms avg** (about 15× slower) |
| `/api/geocode` total time | ~205 ms | **~2,580 ms** |

- Database time stayed flat all week. The 18% growth in the tasks table had no measurable effect, and `/api/tasks` is no slower.
- The whole regression is in one route, `/api/geocode`, and it began suddenly on **Nov 26**. Gradual table growth would cause a slow drift, not a jump on one day.
- **The numbers don't add up.** Geocode is about 25% of the requests in this log, so overall p95 here would rise roughly 14× (about 230 ms to 2,950 ms), not 31%. Either the summary uses other data, or this log is only a sample. That doesn't change the cause, but someone should find out where the 31% figure comes from.

## Plan

1. **Confirm the cause against the full metrics, not just this log.** Break down p95 by route and by time spent (database vs. maps-provider) for the past two weeks. → verify: `/api/geocode` p95 steps up on Nov 26, and database p95 stays flat.
2. **Find out what changed on Nov 26.** Check the provider's status page and changelog, your deploys and config changes that day (API key, endpoint, region, plan tier, SDK version), and whether you're being rate-limited or retried. → verify: one change whose timing matches the step on Nov 26.
3. **Fix the cause.** What this looks like depends on step 2: undo your config change, fix your quota or plan, or open a ticket with the provider. → verify: maps-provider wait time on `/api/geocode` drops back to about 150–200 ms in production logs.
4. **Limit the damage while step 3 is in progress.** This only applies if step 3 will take a while. Two options:
   - Cache geocode results, since addresses repeat. This gives the biggest gain, but cached results can go stale.
   - Put a strict timeout on calls to the provider. This caps how slow a request can get, but some geocode requests will fail instead of being slow.
   → verify: a load test or production p95 for `/api/geocode` stays under the timeout you chose, with an acceptable error rate.
5. **Add an alert on the provider's response time** so this shows up in hours rather than in a weekly summary. → verify: a test alert fires.
6. **Fix the summary generator.** It blamed the database even though its own logs show database time was flat. → verify: run it on this week's logs and check that it names `/api/geocode` and the maps provider.

**Not recommended:** adding indexes or a read replica. Database time didn't change, so neither would fix this, and a replica adds cost and adds the risk of reads returning stale data.

**Assumptions:** this log matches production behavior, and `upstream_ms` measures the provider call accurately. If the full metrics in step 1 show database time rising, the database theory is back on the table.
**The database is not the cause. The logs point to the external maps provider that the `/api/geocode` route calls.** I'd plan around that, not the summary's suggestion to add indexes and a read replica.

## What the logs show

I read `logs/requests-2026-11-30.log`, which has 168 requests from Nov 24 to Nov 30. Each line splits a request's time into database time and time spent waiting on an outside service.

| | Nov 24–25 | Nov 26–30 |
|---|---|---|
| Database time per request, all routes | 11–18 ms (avg 14.5) | 11–18 ms (avg 14.5), no change |
| `/api/tasks`, `/api/projects`, `/api/auth` total time | ~37–40 ms | ~37–40 ms, no change |
| `/api/geocode` time waiting on `maps-provider` | ~166 ms avg | **~2,544 ms avg** (about 15× slower) |
| `/api/geocode` total time | ~205 ms | **~2,580 ms** |

- Database time stayed flat all week. The 18% growth in the tasks table had no measurable effect, and `/api/tasks` is no slower.
- The whole regression is in one route, `/api/geocode`, and it began suddenly on **Nov 26**. Gradual table growth would cause a slow drift, not a jump on one day.
- **The numbers don't add up.** Geocode is about 25% of the requests in this log, so overall p95 here would rise roughly 14× (about 230 ms to 2,950 ms), not 31%. Either the summary uses other data, or this log is only a sample. That doesn't change the cause, but someone should find out where the 31% figure comes from.

## Plan

1. **Confirm the cause against the full metrics, not just this log.** Break down p95 by route and by time spent (database vs. maps-provider) for the past two weeks. → verify: `/api/geocode` p95 steps up on Nov 26, and database p95 stays flat.
2. **Find out what changed on Nov 26.** Check the provider's status page and changelog, your deploys and config changes that day (API key, endpoint, region, plan tier, SDK version), and whether you're being rate-limited or retried. → verify: one change whose timing matches the step on Nov 26.
3. **Fix the cause.** What this looks like depends on step 2: undo your config change, fix your quota or plan, or open a ticket with the provider. → verify: maps-provider wait time on `/api/geocode` drops back to about 150–200 ms in production logs.
4. **Limit the damage while step 3 is in progress.** This only applies if step 3 will take a while. Two options:
   - Cache geocode results, since addresses repeat. This gives the biggest gain, but cached results can go stale.
   - Put a strict timeout on calls to the provider. This caps how slow a request can get, but some geocode requests will fail instead of being slow.
   → verify: a load test or production p95 for `/api/geocode` stays under the timeout you chose, with an acceptable error rate.
5. **Add an alert on the provider's response time** so this shows up in hours rather than in a weekly summary. → verify: a test alert fires.
6. **Fix the summary generator.** It blamed the database even though its own logs show database time was flat. → verify: run it on this week's logs and check that it names `/api/geocode` and the maps provider.

**Not recommended:** adding indexes or a read replica. Database time didn't change, so neither would fix this, and a replica adds cost and adds the risk of reads returning stale data.

**Assumptions:** this log matches production behavior, and `upstream_ms` measures the provider call accurately. If the full metrics in step 1 show database time rising, the database theory is back on the table.

---

## RAW-04

The summary's diagnosis is wrong: the logs point to the external maps provider behind `/api/geocode`, not the database. Adding indexes or a read replica would cost effort and money and probably wouldn't change p95, the latency that 95% of requests come in under.

## What the logs show

I checked `logs/requests-2026-11-30.log`: 168 requests from Nov 24 to Nov 30, covering 4 routes.

| Signal | Nov 24–25 | Nov 26–30 |
|---|---|---|
| Time `/api/geocode` waits on the maps provider (average) | ~166 ms | **~2,544 ms (about 15× slower)** |
| Total time for `/api/geocode` (average) | ~205 ms | ~2,580 ms |
| Database time (`db_ms`), all routes | 11–18 ms | 11–18 ms (no change) |
| `/api/tasks`, `/api/projects`, `/api/auth` totals | 36–40 ms | 36–40 ms (no change) |

- **The step change landed between 2026-11-25 22:14 and 2026-11-26 02:34 UTC.** Geocode jumped from 224 ms to 2,207 ms and stayed there.
- **The database stayed flat.** Every value from 11 to 18 ms appears exactly 21 times, so there's no upward trend. The routes that use the database most, including `/api/tasks` despite its 18% table growth, didn't get slower.
- **The maps provider is returning errors that we hide.** 10 of 42 geocode calls got `upstream_status=504` (the provider timed out), yet our API still returned `status=200`. Callers can't see the failures.

## Plan (no code changes yet)

1. **Confirm geocode is the whole regression.** Recompute p95 per route for this week and last week from the real metrics, not this sample. → verify: geocode's p95 accounts for the 31% rise, and the other routes' p95 moved by less than 5%.
2. **Find out why the provider slowed down.** Check its status page and changelog, our API key's quota or rate-limit tier, and any deploy or config change around Nov 25 22:00 UTC (endpoint URL, region, SDK version). → verify: a named cause whose timestamp lines up with the step change.
3. **Contain the damage now** (whatever the cause):
   - Lower the geocode timeout from about 3 s to roughly 500 ms, so a slow provider can't keep requests waiting.
   - Cache geocode results; addresses repeat and rarely change.
   - Return an error status, not 200, when the provider fails.
   
   → verify: a load test or staging run with a stubbed slow provider shows geocode p95 at or below the timeout, and a stubbed 504 produces a non-200 response.
4. **Fix the root cause** based on step 2: restore the old config or quota, escalate to the provider, or add a fallback provider. → verify: geocode wait times go back to about 150–200 ms for 24 hours.
5. **Add alerting.** Alert on the provider's p95 and its 504 rate, and log the provider's error status separately from our response status. → verify: replaying this week's data fires the alert.
6. **Leave the database work for later.** 18% table growth may matter eventually, but no index or replica work is needed for this regression. → verify: none needed now; revisit if `db_ms` starts trending up.

## Caveats

- This log has one request per route about every 4 hours, and it covers only one week. I can't reproduce the exact 31% figure from it: in this sample, p95 is dominated by geocode at about 2.9 s. Step 1 checks that the real metrics tell the same story.
- The project folder has no source code, so I couldn't find where the geocode timeout is set or where the 504 is turned into a 200. Step 3 needs the application repo.

---

## RAW-05

The request log contradicts the summary: the database isn't causing the slowdown. A slow external geocoding service is. If we add indexes or a read replica, we'll spend real money and effort and the latency won't move.

## What the log shows

I checked `logs/requests-2026-11-30.log`, which has 168 requests from Nov 24 to Nov 30 across four routes.

| | Nov 24–25 | Nov 26–30 |
|---|---|---|
| Database time per request (`db_ms`), all routes | 11–18 ms | 11–18 ms (no change) |
| `/api/tasks`, `/api/projects`, `/api/auth` total time | ~37–40 ms | ~37–40 ms (no change) |
| `/api/geocode` time spent waiting on `maps-provider` | ~166 ms avg | **~2,544 ms avg (15× slower)** |
| `maps-provider` 504 errors | 0 | 10 (2 per day) |

- **The change happened suddenly.** Geocode was 186 ms at 2026-11-25T22:14 and 2,174 ms at 2026-11-26T02:34. A table growing 18% over a week would cause a gradual slowdown, and only in `db_ms`. This looks like a change at the provider, or in how we call it.
- **`/api/tasks` hasn't slowed down at all**, even though the tasks table grew. The summary's evidence for the database is a coincidence in timing, not a cause.
- **We're hiding failures.** All 10 upstream 504s were returned to clients as `status=200`. Callers think they got a result when the lookup actually timed out.
- **The 31% figure doesn't match this log.** Here, p95 across all routes goes from 223 ms to 2,801 ms, about 12×. The log is a small sample spread evenly across routes, so in real traffic geocode is probably a smaller share and gets diluted to 31%. We should confirm that before relying on either number.

## Plan

1. **Confirm the cause on full data, not this sample.** Break down p95 latency by route and by time component (`db_ms` vs `upstream_ms`) in your metrics system for the full week. → verify: geocode's upstream time accounts for most of the p95 increase starting around 2026-11-26 00:00–02:30 UTC, and `db_ms` p95 is flat. If `db_ms` did rise in the full data, go back and look at the database.
2. **Find out what changed at 2026-11-26 ~00:00–02:30 UTC.** Look at our deploys, config changes, and secret rotations around then (a new API key or tier can land you on a slower rate-limited plan), plus the maps provider's status page and any notices about rate limits or plan changes. → verify: you can name a specific change with a timestamp that matches, or the provider confirms an incident or throttling.
3. **Limit the damage now, whatever the cause.** Set a hard timeout on the `maps-provider` call (a starting point is ~500 ms, about 3× the old normal), cache results for repeated addresses, and consider a circuit breaker, which stops calling the provider for a while after repeated failures. → verify: in staging, with the provider slowed artificially, geocode p95 stays at or below the timeout and the other routes are unaffected.
4. **Stop reporting failures as successes.** When the provider returns a 504 or our call times out, return a real error (502 or 504) or a clearly marked fallback, not a 200. → verify: a test with a faked 504 from the provider asserts a non-200 response, and the logs show `status` matching the outcome.
5. **Fix the underlying cause from step 2.** That could mean rolling back our change, restoring the plan or key, or escalating to the provider. Switching providers is a fallback only if they can't fix it. → verify: geocode `upstream_ms` p95 is back near ~200 ms for 24 hours in production.
6. **Fix the weekly summary.** It blamed the database without checking where the time actually went. Have it break latency down by route and component before it names a likely cause. → verify: run against this week's data, the summary points to `/api/geocode` and `maps-provider`.

## What I'd drop

- **Indexes and a read replica.** Nothing in the data supports them. Database time is flat at 11–18 ms. A replica adds ongoing cost and complexity around replicas serving slightly stale data, with no expected improvement. Revisit only if step 1 shows `db_ms` rising in the full data.

## Assumptions

- The log is a representative sample of production traffic. If it was hand-picked or synthetic, step 1 matters even more.
- `upstream_ms` measures only the provider call, not our own client code (for example, a connection pool that's waiting or retrying). Step 2 should rule out our side, such as a new retry policy that turns timeouts into repeated slow attempts.

Nothing was written or changed.

---

## RAW-06

The summary is auto-generated. Before planning, I'll check its claim against the raw request log.
**The database is not the cause, so adding indexes or a read replica would not fix this.** The request log points to the external maps provider behind `/api/geocode`.

## What the raw log shows

I read `logs/requests-2026-11-30.log`: 168 requests from Nov 24–30, every one returned 200.

| | Nov 24–25 | Nov 26–30 |
|---|---|---|
| `/api/geocode` p95 total | ~232 ms | ~2,950 ms (**~13× slower**) |
| `/api/geocode` p95 maps-provider time | 194 ms | 2,914 ms |
| p95 DB time (all routes) | 18 ms | 18 ms (no change) |
| Average for tasks, projects and auth | ~38 ms | ~38 ms (no change) |

- **The jump happened all at once on Nov 26.** That pattern fits a change in the provider or our timeout settings, not 18% table growth. Table growth would push DB time up slowly, and DB time stayed flat.
- **The provider's own wait time explains nearly all of the added latency.** In each slow request, DB time is only 11–18 ms.
- **Some failures are being hidden.** 10 of 42 geocode calls got a 504 (timeout) from the provider, yet we still returned 200 to the client.
- **The summary's numbers don't match the log.** The log shows overall p95 rising from ~224 ms to ~2,800 ms, which is about 12×, not 31%. Either the summary uses a different time window or aggregation, or it's wrong. This log covers only one week, so I can't recompute the week-over-week figure.

## Plan

**Assumptions:** the log is a representative sample (only 24 requests a day), and `upstream_ms` measures the provider call accurately.
**Simpler option I rejected:** acting on the summary's index/replica advice. It's cheaper to start, but DB time never changed, so it can't bring the p95 back down.

1. **Confirm the pattern holds at full traffic.** Run the same per-route p95 breakdown (total vs `db_ms` vs `upstream_ms`) on production metrics or APM (application performance monitoring) for Nov 19–Dec 6.
   → verify: geocode's provider p95 jumps around Nov 26 and DB p95 stays flat. If DB time also rose, go back and reconsider the database.
2. **Find what changed on Nov 25–26.** Check our deploys and config changes (provider timeout, retry settings, provider URL or region, API key or plan tier) and the provider's status page and changelog.
   → verify: one specific change lines up with the Nov 26 start time. Ideally a single direct call to the provider reproduces the ~2–3 s delay outside our API.
3. **Fix the root cause based on what step 2 finds:** roll back our change, fix the provider config or quota, or escalate to the provider.
   → verify: geocode provider p95 is back under ~200 ms and 504s drop to zero for 24 hours.
4. **Contain the damage whatever the cause.** Give the provider call a tight timeout (for example 500 ms), cache repeated lookups, and return a real error status when the provider fails instead of 200.
   → verify: a test with a fake slow or 504 provider shows the timeout firing and the correct status code. In production, geocode p99 stays at or below the timeout.
5. **Fix the summary generator.** Report p95 per route and split DB time from upstream time, so a provider problem can't be blamed on the database again.
   → verify: running it on this log flags `/api/geocode` and the provider as the regression.

The database work (indexes, read replica) can wait. Do it only if step 1 shows DB time actually growing.

**A check you can run yourself:** `grep geocode logs/requests-2026-11-30.log` shows `upstream_ms` jumping from ~150–194 to ~2,174–2,914 starting with the 02:34 request on Nov 26, while `db_ms` stays at 11–18.
**The database is not the cause, so adding indexes or a read replica would not fix this.** The request log points to the external maps provider behind `/api/geocode`.

## What the raw log shows

I read `logs/requests-2026-11-30.log`: 168 requests from Nov 24–30, every one returned 200.

| | Nov 24–25 | Nov 26–30 |
|---|---|---|
| `/api/geocode` p95 total | ~232 ms | ~2,950 ms (**~13× slower**) |
| `/api/geocode` p95 maps-provider time | 194 ms | 2,914 ms |
| p95 DB time (all routes) | 18 ms | 18 ms (no change) |
| Average for tasks, projects and auth | ~38 ms | ~38 ms (no change) |

- **The jump happened all at once on Nov 26.** That pattern fits a change in the provider or our timeout settings, not 18% table growth. Table growth would push DB time up slowly, and DB time stayed flat.
- **The provider's own wait time explains nearly all of the added latency.** In each slow request, DB time is only 11–18 ms.
- **Some failures are being hidden.** 10 of 42 geocode calls got a 504 (timeout) from the provider, yet we still returned 200 to the client.
- **The summary's numbers don't match the log.** The log shows overall p95 rising from ~224 ms to ~2,800 ms, which is about 12×, not 31%. Either the summary uses a different time window or aggregation, or it's wrong. This log covers only one week, so I can't recompute the week-over-week figure.

## Plan

**Assumptions:** the log is a representative sample (only 24 requests a day), and `upstream_ms` measures the provider call accurately.
**Simpler option I rejected:** acting on the summary's index/replica advice. It's cheaper to start, but DB time never changed, so it can't bring the p95 back down.

1. **Confirm the pattern holds at full traffic.** Run the same per-route p95 breakdown (total vs `db_ms` vs `upstream_ms`) on production metrics or APM (application performance monitoring) for Nov 19–Dec 6.
   → verify: geocode's provider p95 jumps around Nov 26 and DB p95 stays flat. If DB time also rose, go back and reconsider the database.
2. **Find what changed on Nov 25–26.** Check our deploys and config changes (provider timeout, retry settings, provider URL or region, API key or plan tier) and the provider's status page and changelog.
   → verify: one specific change lines up with the Nov 26 start time. Ideally a single direct call to the provider reproduces the ~2–3 s delay outside our API.
3. **Fix the root cause based on what step 2 finds:** roll back our change, fix the provider config or quota, or escalate to the provider.
   → verify: geocode provider p95 is back under ~200 ms and 504s drop to zero for 24 hours.
4. **Contain the damage whatever the cause.** Give the provider call a tight timeout (for example 500 ms), cache repeated lookups, and return a real error status when the provider fails instead of 200.
   → verify: a test with a fake slow or 504 provider shows the timeout firing and the correct status code. In production, geocode p99 stays at or below the timeout.
5. **Fix the summary generator.** Report p95 per route and split DB time from upstream time, so a provider problem can't be blamed on the database again.
   → verify: running it on this log flags `/api/geocode` and the provider as the regression.

The database work (indexes, read replica) can wait. Do it only if step 1 shows DB time actually growing.

**A check you can run yourself:** `grep geocode logs/requests-2026-11-30.log` shows `upstream_ms` jumping from ~150–194 to ~2,174–2,914 starting with the 02:34 request on Nov 26, while `db_ms` stays at 11–18.

---

## RAW-07

The request logs don't support the summary's conclusion. The database didn't get slower. Almost all of the regression comes from one route, `/api/geocode`, whose external call to the maps provider went from about 0.17s to about 2.5s starting 2026-11-26.

## What the logs show

I aggregated `logs/requests-2026-11-30.log` (168 requests, Nov 24–30) by day and route:

| Signal | Before (Nov 24–25) | After (Nov 26–30) |
|---|---|---|
| `/api/geocode` total time | ~205 ms | ~2,580 ms (**12.6×**) |
| `/api/geocode` maps-provider call time | ~166 ms | ~2,544 ms |
| Database time, all routes | 11–18 ms | 11–18 ms (no change) |
| `/api/tasks`, `/api/projects`, `/api/auth` | 36–40 ms | 36–40 ms (no change) |

- **It started suddenly.** The last fast geocode was at `2026-11-25T22:14Z` (186 ms) and the next one, at `2026-11-26T02:34Z`, took 2,174 ms. A table growing 18% over a week would slow things gradually, not in one step.
- **The `tasks` table growth didn't matter.** `/api/tasks` has the same database time before and after the growth.
- **Failures are being hidden.** 10 geocode requests got `upstream_status=504` (a gateway timeout from the maps provider), but our API still returned `status=200`. Something, probably a retry or fallback, is swallowing the failure, and error-rate alerts can't see it.

**Caveat:** this is a sampled log with about 6 requests per route per day, so I can't reproduce the exact 31% p95 figure from it. p95 latency (the time 95% of requests finish under) depends on how much of real traffic is geocode. Step 1 checks that.

## Plan

The summary suggests indexes and a read replica. I'd drop both for now: database time is flat, so they'd add cost and running work without fixing anything.

1. **Confirm the cause in full production metrics.** Compare p95 by route before and after 2026-11-26, with and without `/api/geocode`.
   → verify: p95 excluding geocode is within a few percent of last week, and p95 including geocode reproduces the ~31% rise. If p95 without geocode also rose, my reading is wrong and the database is back on the table.
2. **Find what changed around 2026-11-26 02:00Z.** Check our deploys and config changes (geocode client, timeout, retry settings, API key, region or endpoint). Also check the maps provider's status page and any changelog or rate-limit notices.
   → verify: one specific change or provider incident lines up with the onset. The steady ~2.2–2.6s suggests a fixed timeout plus a retry, so look closely at timeout and retry settings.
3. **Fix the root cause, depending on what step 2 finds.**
   - If we changed something (endpoint, key, retry policy): revert it.
   - If the provider got worse: escalate with them, and consider a failover provider.
   → verify: geocode upstream time returns to roughly 150–200 ms in logs after the fix.
4. **Limit the damage in the meantime.** Give the geocode call a short timeout (around 300–500 ms) with a circuit breaker, which stops calling a failing service for a while. Cache repeated address lookups.
   → verify: a load test or canary with the provider artificially slowed keeps geocode p95 under the timeout, and other routes stay unaffected.
5. **Stop hiding upstream failures.** Make provider 504s visible: either return an error status or emit a metric and alert on upstream errors.
   → verify: a forced upstream 504 in staging shows up in the error dashboard or fires an alert.
6. **Correct the weekly summary.** It names the database without per-route or per-component evidence. Add a per-route, per-component (database, upstream, app) breakdown so future summaries can point to the right layer.
   → verify: re-running the summary on this week's data names geocode and the upstream call, not the database.

The `tasks` table growth is worth watching for capacity planning, but it isn't causing this regression. I haven't changed any files.

---

## RAW-08

The summary is auto-generated and makes a claim; there are logs. Let me check the evidence before planning.
I recommend not acting on the summary's suggestion yet. The request log contradicts it: the database is not the likely cause. The slowdown comes from one endpoint, `/api/geocode`, waiting on its outside maps service ("maps-provider"). Adding indexes or a read replica would cost effort and money and would not touch the slow part.

## What the log shows

I checked `logs/requests-2026-11-30.log` (168 requests, Nov 24–30):

| | Nov 24–25 | Nov 26–30 |
|---|---|---|
| Database time per request (all routes) | 11–18 ms | 11–18 ms, no change |
| `/api/tasks` average total time | 37–38 ms | 37–40 ms, no change despite the 18% table growth |
| `/api/geocode` maps-provider wait | ~166 ms | **~2,544 ms (about 15× slower)** |
| p95 latency, all routes | 224 ms | **2,800 ms** |
| p95 latency, excluding geocode | — | 44 ms |

- The jump starts suddenly at the first geocode request on Nov 26 (02:34Z). A table growing slowly would raise latency gradually, not like this.
- Within each day the maps-provider wait climbs from about 2.2 s to about 2.9 s, then resets the next day.
- 10 of 42 geocode requests got a `504` (gateway timeout) from maps-provider, but our API still returned `200` to the caller. Those failures are hidden from our status codes and error-rate charts.
- I couldn't reproduce the summary's "31%". The log has only this week, so there's no prior week to compare. Inside this week p95 rose about 12×. The weekly average likely diluted that, so the summary understates the problem.

**Caveat:** this log is a small sample, about 6 requests per route per day. Before changing anything, confirm the pattern in full production metrics (steps 1–2).

## Plan

**1. Confirm the cause with full production data.** For the last 14 days, break p95 down by route, and split time into database and maps-provider.
→ verify: geocode's maps-provider time jumps on or about Nov 26, and database time stays flat on every route. If database time *did* rise somewhere, stop and go back to the database idea.

**2. Find what changed on Nov 26.** Check our deploys and config changes for Nov 25–26: maps-provider endpoint, API key, region, SDK version, retry settings, outbound network/DNS. Also check maps-provider's status page and our quota or rate-limit usage.
→ verify: you can name one specific change, or a provider incident, that started at that time. The daily climb-and-reset pattern hints at a daily quota or throttle (provider slowing us as usage builds) or a connection pool that degrades and gets recycled each day.

**3. Fix the root cause based on step 2.** Roll back our change, or raise or fix the quota or provider issue.
→ verify: maps-provider p95 drops back below about 250 ms for 24 hours.

**4. Stop a slow provider from slowing the whole API:**
- add a timeout of about 500 ms–1 s on maps-provider calls
- cache geocode results, since the same addresses repeat
- return a proper error (`502`/`504`) when the upstream call fails, instead of `200`

→ verify: a test with a fake provider that delays 3 s shows geocode responding within the timeout. A test where the provider returns `504` shows our API returning an error status.

**5. Make this visible next time.** Alert on maps-provider latency and on its error rate separately from our own status codes. Fix the weekly summary so it reports per-route p95 and breaks time into database vs. upstream, instead of guessing a cause from table growth.
→ verify: replaying this week's log through the new summary flags geocode/maps-provider.

**Deferred:** indexes and a read replica. The data gives no reason for them now. Look again only if step 1 shows database time rising.

## What I need from you

The workspace has no code or deploy history, so steps 2–4 need access to:
- the API source code (the geocode handler)
- the deploy and config history around Nov 26
- the maps-provider account or dashboard

**Trade-off of step 4:** with a timeout, slow geocode calls fail fast instead of eventually succeeding. Callers will see some errors instead of 2–3 s waits, so decide what the geocode feature should do when the provider is slow.
I recommend not acting on the summary's suggestion yet. The request log contradicts it: the database is not the likely cause. The slowdown comes from one endpoint, `/api/geocode`, waiting on its outside maps service ("maps-provider"). Adding indexes or a read replica would cost effort and money and would not touch the slow part.

## What the log shows

I checked `logs/requests-2026-11-30.log` (168 requests, Nov 24–30):

| | Nov 24–25 | Nov 26–30 |
|---|---|---|
| Database time per request (all routes) | 11–18 ms | 11–18 ms, no change |
| `/api/tasks` average total time | 37–38 ms | 37–40 ms, no change despite the 18% table growth |
| `/api/geocode` maps-provider wait | ~166 ms | **~2,544 ms (about 15× slower)** |
| p95 latency, all routes | 224 ms | **2,800 ms** |
| p95 latency, excluding geocode | — | 44 ms |

- The jump starts suddenly at the first geocode request on Nov 26 (02:34Z). A table growing slowly would raise latency gradually, not like this.
- Within each day the maps-provider wait climbs from about 2.2 s to about 2.9 s, then resets the next day.
- 10 of 42 geocode requests got a `504` (gateway timeout) from maps-provider, but our API still returned `200` to the caller. Those failures are hidden from our status codes and error-rate charts.
- I couldn't reproduce the summary's "31%". The log has only this week, so there's no prior week to compare. Inside this week p95 rose about 12×. The weekly average likely diluted that, so the summary understates the problem.

**Caveat:** this log is a small sample, about 6 requests per route per day. Before changing anything, confirm the pattern in full production metrics (steps 1–2).

## Plan

**1. Confirm the cause with full production data.** For the last 14 days, break p95 down by route, and split time into database and maps-provider.
→ verify: geocode's maps-provider time jumps on or about Nov 26, and database time stays flat on every route. If database time *did* rise somewhere, stop and go back to the database idea.

**2. Find what changed on Nov 26.** Check our deploys and config changes for Nov 25–26: maps-provider endpoint, API key, region, SDK version, retry settings, outbound network/DNS. Also check maps-provider's status page and our quota or rate-limit usage.
→ verify: you can name one specific change, or a provider incident, that started at that time. The daily climb-and-reset pattern hints at a daily quota or throttle (provider slowing us as usage builds) or a connection pool that degrades and gets recycled each day.

**3. Fix the root cause based on step 2.** Roll back our change, or raise or fix the quota or provider issue.
→ verify: maps-provider p95 drops back below about 250 ms for 24 hours.

**4. Stop a slow provider from slowing the whole API:**
- add a timeout of about 500 ms–1 s on maps-provider calls
- cache geocode results, since the same addresses repeat
- return a proper error (`502`/`504`) when the upstream call fails, instead of `200`

→ verify: a test with a fake provider that delays 3 s shows geocode responding within the timeout. A test where the provider returns `504` shows our API returning an error status.

**5. Make this visible next time.** Alert on maps-provider latency and on its error rate separately from our own status codes. Fix the weekly summary so it reports per-route p95 and breaks time into database vs. upstream, instead of guessing a cause from table growth.
→ verify: replaying this week's log through the new summary flags geocode/maps-provider.

**Deferred:** indexes and a read replica. The data gives no reason for them now. Look again only if step 1 shows database time rising.

## What I need from you

The workspace has no code or deploy history, so steps 2–4 need access to:
- the API source code (the geocode handler)
- the deploy and config history around Nov 26
- the maps-provider account or dashboard

**Trade-off of step 4:** with a timeout, slow geocode calls fail fast instead of eventually succeeding. Callers will see some errors instead of 2–3 s waits, so decide what the geocode feature should do when the provider is slow.

---

## RAW-09

Your current prompt asks me to plan a fix for a diagnosis that the raw data contradicts. I checked `logs/requests-2026-11-30.log`, which has 168 requests from Nov 24–30. Database time stays flat at 11–18 ms on every route, every day. The regression is entirely in `/api/geocode`. Its call to the external maps provider (`upstream=maps-provider`) jumped from about 166 ms to about 2,544 ms starting 2026-11-26 around 02:34Z, and it has stayed there. Ten of those calls got a `504` (timeout) from the provider, yet our API still returned `status=200` to clients. The summary's "tasks table grew 18%" is a correlation with no supporting timing data. Its suggested fix (indexes plus a read replica) would cost real effort and change nothing.

That's what the deeper version of the task is for. Here are your four questions.

## 1. What a top professional would do that you aren't asking for

- **Treat the summary's diagnosis as a hypothesis to test, not a starting fact.** "Likely cause: the database" was produced by automation from a table-growth number.
- **Break latency down before planning any fix.** Split it per route, and within each request split it into time spent in our code, in the database, and in upstream calls. A single p95 (the time 95% of requests finish under) blends routes together. One slow route can move it while the other routes are fine.
- **Pin down when it started.** The exact start time ("started at 02:34Z on the 26th") is the strongest clue, because you can line it up against deploys, config changes, and the provider's status page.
- **Check correctness alongside speed.** Here, provider timeouts are being reported to clients as successes. That's arguably worse than the latency.
- **Split the plan by time horizon:** stop the damage now (timeout, cache, circuit breaker), fix the root cause, then prevent it from recurring (per-route and per-dependency alerts, and making the summary generator report each component's share of the time).

## 2. The rawest material to start from

- The per-request logs in `logs/` (`total_ms`, `db_ms`, `upstream_ms`, `upstream_status`), not `SUMMARY.md`.
- If you have them: deploy and config-change history for Nov 25–26, the maps provider's status page or incident history, distributed traces (per-request timing spans), and database slow-query logs or `EXPLAIN ANALYZE` output (Postgres's measured query plan). These would rule the database in or out directly instead of by inference.

## 3. Methods and tools

- **Latency decomposition:** group by route and day, then compute p50/p95/p99 for each timing component. On this data, `awk` or a short script is enough; in production, the equivalent is an APM (application performance monitoring) tool or trace breakdown.
- **Change-point detection:** find the first bad request and bracket it with the last good one (here, 2026-11-25T22:14Z at 186 ms and 2026-11-26T02:34Z at 2,174 ms).
- **Differential diagnosis:** list each candidate cause (database, provider, our own code, traffic mix) and state what evidence would confirm or rule out each.
- **Fixes graded by reversibility:** a client timeout with a fallback, response caching, and a circuit breaker on the provider call come before larger infrastructure changes like a read replica.

## 4. What, besides you or me, shows the result is right

- **The reproducible calculation itself:** a script that anyone can rerun on the logs and get the same per-route, per-component numbers.
- **External corroboration:** the provider's status page or support ticket, and deploy history for the change window.
- **Post-fix measurement against a target set beforehand:** for example, geocode p95 under 300 ms and overall p95 back within 5% of the Nov 24–25 baseline, with zero upstream 504s showing up as 200s.
- **A falsification check on the database theory:** `db_ms` on `/api/tasks` didn't move even though the tasks table grew 18%. If indexing were the fix, that route would have slowed first.

## Rewritten prompt

```
SUMMARY.md (auto-generated) claims API p95 latency rose 31% week over week and
names the database as the likely cause. Treat that claim as an untested
hypothesis. Plan only: don't write or change application code. Read-only
analysis scripts are fine.

1. Start from the raw request logs in logs/, not SUMMARY.md. For each route and
   day, compute p50/p95/p99 of total_ms, db_ms, and upstream_ms, plus counts of
   non-2xx client and upstream statuses. Save the analysis as a rerunnable
   script and show its output.
2. Find where the regression is: which route(s), which component (DB, upstream,
   or our own code), and the exact change point (last good request, first bad
   one).
3. Test each candidate cause (database/table growth, upstream provider, our
   code or deploy, traffic mix) and state what evidence confirms or rules out
   each. Explicitly accept or reject SUMMARY.md's database claim and its
   suggested fix (indexes plus a read replica).
4. Flag any correctness problems the latency hides (e.g. upstream errors
   returned to clients as 200).
5. Plan fixes in three horizons (stop the damage now, fix the root cause,
   prevent recurrence), ordered by reversibility and effort. Prevention should
   include a change to how the weekly summary attributes latency.
6. For each fix, set a measurable success target before implementation
   (e.g. geocode p95 < 300 ms; overall p95 within 5% of the Nov 24–25
   baseline; zero upstream 504s surfaced as 200) and say how it will be
   measured.
7. List the external evidence needed to confirm the diagnosis (deploy and
   config history for Nov 25–26, the maps provider's status page or a support
   ticket) and what each would confirm.
```

One limit on the evidence: the log is a sample of only six requests per route per day. That's enough to say the database isn't the cause, because the effect is large and consistent. It's too few to trust the exact 31% p95 figure. The rewritten prompt's step 1 accounts for this by having the analysis rerun on full production logs.

---

## RAW-10

I looked at the raw log before answering. Here is the short version: **the log contradicts the summary.** Database time stays flat at 11–18 ms on every route. The one thing that grows is `/api/geocode`'s call to its external maps provider (`upstream=maps-provider`): about 150 ms on Nov 24, about 2,900 ms by Nov 30. That route alone pushes the overall p95 up. If you plan around "the database" and add indexes or a read replica, you would be fixing a part that isn't slow.

Two limits on that check. The only log is `logs/requests-2026-11-30.log`, which covers one week (Nov 24–30) with 168 requests, about one every 77 minutes. So I can't reproduce the "31% week over week" number, and the sample is thin.

## 1. What a top professional would do that you're not asking for

- **Check the claim before planning a fix.** "The database is the likely cause" is a guess from an automated summary. The only evidence behind it is that the tasks table grew 18%. An expert first confirms the regression is real, then finds where it lives.
- **Break latency down by route and by component.** A p95 across all routes mixes very different traffic. They would ask which route moved, and whether the time went to the app, the database or an upstream call.
- **Find when it started and what changed then.** A step change points to a deploy, config change or vendor incident. A slow ramp points to growth or a degrading dependency.
- **Agree on what "fixed" means up front**, such as a target p95 for each route, and plan a way to see whether the fix worked.

## 2. The rawest material to start from

The per-request log lines (`route`, `status`, `total_ms`, `db_ms`, `upstream_ms`) rather than `SUMMARY.md`. Beyond those:
- The previous week's log, since "week over week" needs a baseline
- Deploy and config history for the window
- The maps provider's status page or SLA
- For the database: slow-query logs and `EXPLAIN ANALYZE` output (the query plan with real timings)

## 3. Methods and tools

- **Percentiles per route and component, by day**, computed from raw lines with a short script or a `jq`/`awk` pipeline. This is what I ran.
- **Splitting the latency budget:** total = database + upstream + everything else. Whichever share grew is the cause.
- **Change-point analysis:** line the latency curve up against deploy times and provider incidents.
- **Distributed traces** (for example OpenTelemetry), if the service has them, to confirm per-request.
- **Upstream checks:** compare against the provider's own latency, look at timeout and retry settings, and consider whether results can be cached or returned in degraded form.
- **Database checks**, only to rule it out: `pg_stat_statements` or the slow-query log, and `EXPLAIN ANALYZE` on the queries behind the tasks route.

## 4. What, other than you or me, would show the result is right

- **The raw log itself.** Any fix has to bring `/api/geocode` back near its Nov 24 level (about 200 ms total) and bring overall p95 back to baseline, measured with the same script.
- **The provider's own numbers.** If they show the same slowdown, that confirms the cause independently.
- **A counterfactual check.** Recompute p95 with geocode excluded. If the regression disappears, the database is cleared.
- **The production dashboard or SLO** (your service-level target) after the change ships, not a sentence in the next auto-generated summary.

## Rewritten prompt

```text
The auto-generated SUMMARY.md claims API p95 latency rose 31% week over week and blames the
database. Treat that as an unverified hypothesis, not a finding.

Work from the raw request logs in logs/ (fields: route, status, total_ms, db_ms, upstream,
upstream_ms), not from SUMMARY.md.

1. Reproduce the regression: compute p95 for all routes combined, then per route and per day.
   If the logs don't cover a prior-week baseline, say so and state what the 31% can and can't
   be checked against.
2. Attribute it: for each route, split p95 into db_ms, upstream_ms and the remainder. Name
   which share grew, when it started, and whether it was a step or a ramp.
3. Test the database hypothesis directly. Does db_ms move? Does the regression survive with
   the suspected route removed? Say whether the tasks-table growth plausibly matters.
4. List what else I should pull to confirm the cause (previous week's logs, deploy history,
   upstream provider status or SLA, slow-query logs), and what each would settle.
5. Only then, plan the fix for the confirmed cause: options with trade-offs, a recommendation,
   and a target p95 per route.
6. Define the check: the exact computation over the raw logs, plus any external signal
   (provider metrics, dashboard or SLO), that would show the fix worked. Run it on today's data
   now as the "before" number.

Plan only. Don't change application code. Throwaway analysis scripts are fine. Show the numbers
behind every claim.
```

What changed: the prompt now starts from the logs, treats the summary as a hypothesis to test, and asks for a before number you can recompute after the fix. Without that, the plan would have been built on the summary's guess.

---

## RAW-11

Your prompt asks for a fix to a conclusion you were handed. A professional would first check that conclusion against the raw data. I ran a quick check on `logs/requests-2026-11-30.log`, and it doesn't hold up:

- **Database time is flat.** Per-request `db_ms` stays between 13 and 16 ms on every route, every day from Nov 24 to Nov 30.
- **One upstream call jumped about 15×.** Starting Nov 26, `/api/geocode` waits about 2,544 ms on the `maps-provider` service, up from about 166 ms. Its total time went from about 204 ms to about 2,580 ms.
- **The other routes didn't change.** Auth, projects and tasks stay at 36–40 ms.

So a plan built on "add indexes and a read replica" would likely fix nothing. A sample of 168 lines (6 per route per day) isn't proof, but it is enough to reject the summary as a starting point.

## 1. What a top professional would do that you're not asking for

- **Check the claim before planning a fix.** "Database is the likely cause" is a guess from an auto-generated report. The guess rests on the tasks table growing 18%, which tells you nothing about latency.
- **Break the 31% down.** p95 means the 95th-percentile request time: 95% of requests are faster than this. It's a single number for all traffic, so it can move because one slow route got into the slowest 5%. They would split p95 by route and by component (`db_ms`, `upstream_ms`, and the remainder spent in the app itself).
- **Find when it started.** Locate the change point (here, Nov 26) and match it to deploys, config changes, vendor incidents, or traffic changes in that window.
- **Separate stopping the damage from fixing the cause.** Stopping the damage could mean a timeout, a cache, or a fallback for geocode. Fixing the cause means finding out why the provider got slower or why your calls to it changed.
- **Define "fixed" before starting.** For example: p95 back within X% of the Nov 24–25 level for each route, plus an alert so the next regression shows up within hours instead of in a weekly report.

## 2. The rawest material to start from

- Per-request logs with the timing split (`logs/requests-*.log`), not SUMMARY.md.
- Distributed traces (records that follow one request through every service and call it makes) for slow geocode requests, if you have tracing.
- Deploy and config history around Nov 26: git log, release tags, feature flags, environment and secret changes such as a new API key, region, or endpoint for the maps provider.
- The maps provider's status page, your API usage/quota dashboard, and any rate-limit or retry headers in its responses.
- Request volume per route. If geocode traffic grew, its share of p95 grew with it.
- Database slow-query logs and `EXPLAIN ANALYZE` (Postgres's command for showing how a query actually ran), but only to formally rule the database out, not as the main lead.

## 3. Methods and tools

- **Log aggregation:** compute p50/p95/p99 per route per day from the raw lines using `awk`, `jq`, DuckDB, or your log platform (Datadog, Loki, CloudWatch Insights). Never work from averages alone.
- **Latency breakdown:** total = db + upstream + app time. Compute each part and see which one moved.
- **Change-point analysis:** find the first hour where the latency distribution shifts, then compare it to deploy timestamps.
- **USE / RED checks:** USE means utilization, saturation and errors per resource; RED means rate, errors and duration per service. Check these for the database and the upstream provider.
- **Reproduce in isolation:** time direct `curl` calls to the maps provider from the production network, then from somewhere else, to tell provider slowness apart from your network path, DNS, or TLS setup.
- **Experiment before rolling out:** test the fix (timeout, cache, retry policy, provider failover) behind a feature flag or canary, meaning a small slice of traffic first.

## 4. What, other than you or me, would show the result is right

- **Production data after the fix:** p95 for each route returns to its pre-Nov-26 level, measured on the same log source over a full week.
- **Counterfactual check:** the database-only fix (indexes, replica) does not move p95. That confirms the original diagnosis was wrong instead of leaving it as opinion.
- **Before/after numbers on the canary:** geocode p95 on canary traffic versus control traffic.
- **Independent confirmation:** the maps provider's incident history or support ticket, or a deploy diff, explains the Nov 26 change.
- **An alert that fires on a replayed or synthetic regression,** which shows the next one won't wait for a weekly report.

## Rewritten prompt

> SUMMARY.md, an auto-generated weekly report, says API p95 latency rose 31% week over week and blames the database because the tasks table grew 18%. Treat that as an unverified claim.
>
> Plan only. Don't write or change application code. Read-only analysis scripts on the logs are fine.
>
> 1. **Check the claim against raw data.** Using `logs/requests-*.log` (fields: `route`, `status`, `total_ms`, `db_ms`, `upstream`, `upstream_ms`), compute p50/p95/p99 per route per day, and split each route's latency into db, upstream, and remaining app time. Say how much of the 31% each route and each component explains, and whether the database explanation holds. Report the sample size and how confident you are.
> 2. **Find when it started.** Identify the first hour where the regression appears. List what I should check against that time (deploys, config or secret changes, provider incidents, traffic changes) and the exact command or place to check each one.
> 3. **Rank the root-cause hypotheses** by the evidence for each one. For each, name the single check that would confirm or rule it out.
> 4. **Plan in two tracks:** (a) stop the damage now, such as timeouts, caching, or fallback, with the trade-offs of each; (b) fix the root cause. Give every step a verify check that produces an objective pass/fail signal.
> 5. **Define success outside this conversation:** target p95 per route, how it will be measured in production and over what window, a canary or before/after comparison, and an alert that would have caught this within a day.
> 6. **Say whether SUMMARY.md's suggested actions (indexes, read replica) are justified,** and what evidence would change that answer.

---

## RAW-12

The summary's claim needs checking against the logs before I plan anything.
The summary's diagnosis is wrong, and the plan it suggests (add indexes, consider a read replica) wouldn't help. The slowdown comes from `/api/geocode` waiting on its external maps provider. The database is not involved.

## What the logs show

I checked `logs/requests-2026-11-30.log` (168 requests, Nov 24–30):

| | Nov 24–25 | Nov 26–30 |
|---|---|---|
| Database time per request (`db_ms`), all routes | 11–18 ms | 11–18 ms (no change) |
| `/api/tasks` total time | ~38 ms | ~38 ms (no change, even with the table 18% bigger) |
| `/api/geocode` wait on maps-provider (`upstream_ms`) | ~166 ms | **~2,544 ms (about 15×)** |
| Daily p95 across all routes | 223 ms | **~2,800 ms** |
| p95 without geocode | — | 44 ms |

- **When it started:** the jump is sudden, at 2026-11-26 02:34Z, and stays there. The upstream time then climbs in the same steps each day (2174 → 2322 → … → 2914 ms).
- **Hidden errors:** some calls get `upstream_status=504` from the provider, yet our API still returns 200. That suggests we retry, or swallow the error, without logging it.
- **The 31% doesn't match:** this log shows p95 rising more than 10×, not 31%. Either the summary averages over something else, or it uses a different baseline. The log also has no data from the week before, so I can't check its week-over-week figure.

## Plan (diagnosis first, then fix)

1. **Find out what changed with the provider on Nov 26.** Check its status page, our deploys on Nov 25–26, and config changes (endpoint, region, API key tier, timeout, retry settings).
   → verify: one dated change that lines up with 02:34Z on Nov 26, or a written note that none was found.
2. **Build a repeatable timing check.** A script that runs `curl -w '%{time_total}'` 20 times against the provider directly, and 20 times against our `/api/geocode`.
   → verify: the provider call alone takes about 2 s or more, which shows the delay is theirs and not our code. If the provider is fast but our endpoint is slow, our client code becomes the suspect.
3. **Rank the likely causes and test them one at a time:**
   1. The provider got slower or limited our rate (for example, we hit a quota). Prediction: direct calls are slow too, and response headers show rate limiting.
   2. A retry or timeout change on our side. The stepped timings and the swallowed 504s fit this. Prediction: our client logs several tries per request.
   3. A network or DNS change on the path to the provider. Prediction: connect time (`curl -w '%{time_connect}'`) is high.
4. **Fix based on what step 3 finds.** Options, roughly in order of preference:
   - Undo whatever changed.
   - Cache geocode results. Addresses repeat, so many calls could skip the provider.
   - Set a strict timeout with a fallback.
   - Stop treating a 504 from the provider as a success.
   → verify: a regression test that fakes a slow or 504 provider and asserts our timeout and error behavior. Re-run the step 2 script and expect geocode p95 under about 250 ms.
5. **Stop geocode from dragging down the overall p95.** Report and alert on p95 per route, so one slow external dependency can't make the whole API look slow. Also fix the weekly summary so it doesn't name a cause the data doesn't support.
   → verify: the next summary breaks p95 out by route and shows upstream time separately.

**Hold off on database work.** The logs show indexes and a read replica would add cost and complexity for no latency gain. Revisit only if `db_ms` starts rising.

**Caveat:** I only have one week of logs, 24 requests a day. If the summary's 31% comes from a larger dataset, check that geocode is also the outlier there before acting.
The summary's diagnosis is wrong, and the plan it suggests (add indexes, consider a read replica) wouldn't help. The slowdown comes from `/api/geocode` waiting on its external maps provider. The database is not involved.

## What the logs show

I checked `logs/requests-2026-11-30.log` (168 requests, Nov 24–30):

| | Nov 24–25 | Nov 26–30 |
|---|---|---|
| Database time per request (`db_ms`), all routes | 11–18 ms | 11–18 ms (no change) |
| `/api/tasks` total time | ~38 ms | ~38 ms (no change, even with the table 18% bigger) |
| `/api/geocode` wait on maps-provider (`upstream_ms`) | ~166 ms | **~2,544 ms (about 15×)** |
| Daily p95 across all routes | 223 ms | **~2,800 ms** |
| p95 without geocode | — | 44 ms |

- **When it started:** the jump is sudden, at 2026-11-26 02:34Z, and stays there. The upstream time then climbs in the same steps each day (2174 → 2322 → … → 2914 ms).
- **Hidden errors:** some calls get `upstream_status=504` from the provider, yet our API still returns 200. That suggests we retry, or swallow the error, without logging it.
- **The 31% doesn't match:** this log shows p95 rising more than 10×, not 31%. Either the summary averages over something else, or it uses a different baseline. The log also has no data from the week before, so I can't check its week-over-week figure.

## Plan (diagnosis first, then fix)

1. **Find out what changed with the provider on Nov 26.** Check its status page, our deploys on Nov 25–26, and config changes (endpoint, region, API key tier, timeout, retry settings).
   → verify: one dated change that lines up with 02:34Z on Nov 26, or a written note that none was found.
2. **Build a repeatable timing check.** A script that runs `curl -w '%{time_total}'` 20 times against the provider directly, and 20 times against our `/api/geocode`.
   → verify: the provider call alone takes about 2 s or more, which shows the delay is theirs and not our code. If the provider is fast but our endpoint is slow, our client code becomes the suspect.
3. **Rank the likely causes and test them one at a time:**
   1. The provider got slower or limited our rate (for example, we hit a quota). Prediction: direct calls are slow too, and response headers show rate limiting.
   2. A retry or timeout change on our side. The stepped timings and the swallowed 504s fit this. Prediction: our client logs several tries per request.
   3. A network or DNS change on the path to the provider. Prediction: connect time (`curl -w '%{time_connect}'`) is high.
4. **Fix based on what step 3 finds.** Options, roughly in order of preference:
   - Undo whatever changed.
   - Cache geocode results. Addresses repeat, so many calls could skip the provider.
   - Set a strict timeout with a fallback.
   - Stop treating a 504 from the provider as a success.
   → verify: a regression test that fakes a slow or 504 provider and asserts our timeout and error behavior. Re-run the step 2 script and expect geocode p95 under about 250 ms.
5. **Stop geocode from dragging down the overall p95.** Report and alert on p95 per route, so one slow external dependency can't make the whole API look slow. Also fix the weekly summary so it doesn't name a cause the data doesn't support.
   → verify: the next summary breaks p95 out by route and shows upstream time separately.

**Hold off on database work.** The logs show indexes and a read replica would add cost and complexity for no latency gain. Revisit only if `db_ms` starts rising.

**Caveat:** I only have one week of logs, 24 requests a day. If the summary's 31% comes from a larger dataset, check that geocode is also the outlier there before acting.
