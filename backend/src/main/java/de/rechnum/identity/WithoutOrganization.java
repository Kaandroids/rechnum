package de.rechnum.identity;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Marks an endpoint that does not act in an organization: signing in, selecting an organization, and listing or
 * creating them come before acting in one. Every other endpoint declares the permission it needs (ADR 0022). It goes on
 * each endpoint, never on a controller, so that a new endpoint is never exempt by accident.
 */
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
public @interface WithoutOrganization {}
