package de.rechnum;

import org.springframework.boot.SpringApplication;

public class TestRechnumApplication {

    public static void main(String[] args) {
        SpringApplication.from(RechnumApplication::main)
                .with(TestcontainersConfiguration.class)
                .run(args);
    }
}
