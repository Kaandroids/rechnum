package de.rechnum.organization;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

// Invitation has no @TenantId, so every query names its organization.
interface InvitationRepository extends JpaRepository<Invitation, UUID> {

    /**
     * The open invitations, and those declined since the given time (#251), so the list says what happened to them. A
     * declined one is left out once its address was invited again, whatever became of that invitation.
     */
    @Query("""
            select i from Invitation i
            where i.tenantId = :tenantId and i.acceptedAt is null and i.revokedAt is null
              and (i.declinedAt is null
                   or (i.declinedAt >= :declinedSince
                       and not exists (select o from Invitation o
                                       where o.tenantId = i.tenantId and o.email = i.email
                                         and o.createdAt > i.declinedAt)))
            order by i.createdAt, i.id""")
    List<Invitation> findListed(UUID tenantId, Instant declinedSince);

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
