package de.rechnum.ratelimit;

import java.time.Duration;

/**
 * Allows {@code requests} requests per {@code period} for each key. Tokens refill continuously (token bucket), so there
 * is no burst at period boundaries.
 *
 * @param name identifies the limit in Redis keys; must be unique
 */
/**
 * @param name names the limit's buckets in Redis
 * @param requests how many requests the period allows, or bytes for a limit on volume
 * @param period how long until the whole limit is available again
 */
public record RateLimit(String name, long requests, Duration period) {}
