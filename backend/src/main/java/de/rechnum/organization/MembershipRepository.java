package de.rechnum.organization;

import java.util.List;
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

    boolean existsByTenantIdAndUserId(UUID tenantId, UUID userId);
}
