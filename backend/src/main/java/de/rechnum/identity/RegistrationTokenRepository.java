package de.rechnum.identity;

import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;

interface RegistrationTokenRepository extends JpaRepository<RegistrationToken, UUID> {

    // Locked so that two concurrent requests cannot both consume the same single-use token.
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<RegistrationToken> findByTokenHash(String tokenHash);

    List<RegistrationToken> findAllByEmailAndUsedAtIsNull(String email);
}
