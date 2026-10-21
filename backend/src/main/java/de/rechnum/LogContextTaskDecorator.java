package de.rechnum;

import java.util.Map;
import org.slf4j.MDC;
import org.springframework.core.task.TaskDecorator;
import org.springframework.stereotype.Component;

/**
 * Carries the log context (the request id) into async tasks such as sending mails, so their log lines still point to
 * the request that started them. Spring Boot applies it to the application's task executor.
 */
@Component
class LogContextTaskDecorator implements TaskDecorator {

    @Override
    public Runnable decorate(Runnable task) {
        var context = MDC.getCopyOfContextMap();
        return () -> {
            var previous = MDC.getCopyOfContextMap();
            setContext(context);
            try {
                task.run();
            } finally {
                setContext(previous);
            }
        };
    }

    private static void setContext(Map<String, String> context) {
        if (context == null) {
            MDC.clear();
        } else {
            MDC.setContextMap(context);
        }
    }
}
