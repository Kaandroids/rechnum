/**
 * Rate limits shared by all instances through Redis (ADR 0013). Other modules declare a
 * {@link de.rechnum.ratelimit.RateLimit} and call {@link de.rechnum.ratelimit.RateLimiter#consume} before doing the
 * work.
 */
package de.rechnum.ratelimit;
