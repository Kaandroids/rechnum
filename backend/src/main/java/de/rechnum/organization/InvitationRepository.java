package de.rechnum.organization;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

// Invitation has no @TenantId, so every query names its organization.
interface InvitationRepository extends JpaRepository<Invitation, UUID> {

    @Query("""
            select i from Invitation i
            where i.tenantId = :tenantId and i.acceptedAt is null and i.declinedAt is null and i.revokedAt is null
            order by i.createdAt, i.id""")
    List<Invitation> findOpen(UUID tenantId);

    @Query("""
            select i from Invitation i
            where i.tenantId = :tenantId and i.email = :email
              and i.acceptedAt is null and i.declinedAt is null and i.revokedAt is null""")
    Optional<Invitation> findOpen(UUID tenantId, String email);

    @Query("""
            select i from Invitation i
            where i.tenantId = :tenantId and i.id = :id
              and i.acceptedAt is null and i.declinedAt is null and i.revokedAt is null""")
    Optional<Invitation> findOpenById(UUID tenantId, UUID id);

    Optional<Invitation> findByTokenHash(String tokenHash);
}
