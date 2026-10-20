package de.rechnum.identity;

import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface UserSessionRepository extends JpaRepository<UserSession, UUID> {}
