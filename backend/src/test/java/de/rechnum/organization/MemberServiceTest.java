package de.rechnum.organization;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;

import de.rechnum.identity.Accounts;
import de.rechnum.identity.PersonName;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;

class MemberServiceTest {

    @Test
    void leavesOutAMemberWhoseAccountWasDeletedWhileTheListWasRead() {
        var organizationId = UUID.randomUUID();
        var remaining = new Membership(organizationId, UUID.randomUUID(), Role.OWNER);
        var deleted = new Membership(organizationId, UUID.randomUUID(), Role.VIEWER);
        var memberships = mock(MembershipRepository.class);
        given(memberships.findAllByTenantIdOrderByCreatedAtAscIdAsc(organizationId))
                .willReturn(List.of(remaining, deleted));
        var accounts = mock(Accounts.class);
        given(accounts.profilesOf(anyCollection()))
                .willReturn(Map.of(remaining.getUserId(), new Accounts.Profile("anna@example.com", PersonName.NONE)));
        var service = new MemberService(
                memberships, mock(OrganizationRepository.class), accounts, mock(ApplicationEventPublisher.class));

        var members = service.members(organizationId);

        assertThat(members).extracting(MemberService.Member::email).containsExactly("anna@example.com");
    }
}
