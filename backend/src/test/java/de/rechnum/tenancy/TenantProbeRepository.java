package de.rechnum.tenancy;

import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface TenantProbeRepository extends JpaRepository<TenantProbe, UUID> {}
