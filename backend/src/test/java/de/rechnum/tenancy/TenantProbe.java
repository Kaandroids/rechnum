package de.rechnum.tenancy;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.util.UUID;
import org.hibernate.annotations.TenantId;
import org.hibernate.annotations.UuidGenerator;

// A tenant-owned entity mapped like every production one, for TenantIsolationTest.
@Entity
@Table(name = "tenant_probes")
class TenantProbe {

    @Id
    @UuidGenerator(style = UuidGenerator.Style.VERSION_7)
    private UUID id;

    @TenantId
    @Column(nullable = false, updatable = false)
    private UUID tenantId;

    @Column(nullable = false)
    private String name;

    protected TenantProbe() {}

    TenantProbe(String name) {
        this.name = name;
    }

    TenantProbe(UUID tenantId, String name) {
        this.tenantId = tenantId;
        this.name = name;
    }

    UUID getId() {
        return id;
    }

    UUID getTenantId() {
        return tenantId;
    }

    String getName() {
        return name;
    }
}
