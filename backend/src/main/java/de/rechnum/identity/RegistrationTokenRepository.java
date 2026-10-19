package de.rechnum.identity;

import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

interface RegistrationTokenRepository extends JpaRepository<RegistrationToken, UUID> {

    // Locked so that two concurrent requests cannot both consume the same single-use token.
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<RegistrationToken> findByTokenHash(String tokenHash);

    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("update RegistrationToken t set t.usedAt = :now where t.email = :email and t.usedAt is null")
    void invalidateOpenTokens(String email, Instant now);
}
