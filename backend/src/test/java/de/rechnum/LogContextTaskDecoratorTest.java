package de.rechnum;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.core.task.AsyncTaskExecutor;

@Import(TestcontainersConfiguration.class)
@SpringBootTest
class LogContextTaskDecoratorTest {

    @Autowired
    private AsyncTaskExecutor applicationTaskExecutor;

    @Test
    void asyncTasksKeepTheRequestId() throws Exception {
        MDC.put(RequestIdFilter.MDC_KEY, "request-id-probe");
        CompletableFuture<String> requestIdInTask;
        try {
            requestIdInTask = applicationTaskExecutor.submitCompletable(() -> MDC.get(RequestIdFilter.MDC_KEY));
        } finally {
            MDC.remove(RequestIdFilter.MDC_KEY);
        }

        assertThat(requestIdInTask.get()).isEqualTo("request-id-probe");
    }
}
