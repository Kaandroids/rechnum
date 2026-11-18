package de.rechnum.organization;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

interface MembershipRepository extends JpaRepository<Membership, UUID> {

    @Query("""
            select new de.rechnum.organization.UserOrganization(o.id, o.name, m.role)
            from Membership m join Organization o on o.id = m.tenantId
            where m.userId = :userId
            order by o.name, o.id""")
    List<UserOrganization> findOrganizationsOfUser(UUID userId);

    @Query("""
            select new de.rechnum.organization.UserOrganization(o.id, o.name, m.role)
            from Membership m join Organization o on o.id = m.tenantId
            where m.userId = :userId and m.tenantId = :organizationId""")
    Optional<UserOrganization> findOrganizationOfUser(UUID userId, UUID organizationId);

    boolean existsByTenantIdAndUserId(UUID tenantId, UUID userId);

    @Query("select m.userId from Membership m where m.tenantId = :tenantId and m.userId in :userIds")
    Set<UUID> findMemberIds(UUID tenantId, Collection<UUID> userIds);

    Optional<Membership> findByTenantIdAndUserId(UUID tenantId, UUID userId);

    List<Membership> findAllByTenantIdOrderByCreatedAtAscIdAsc(UUID tenantId);

    long countByTenantIdAndRole(UUID tenantId, Role role);
}
