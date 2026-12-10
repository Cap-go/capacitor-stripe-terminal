package app.capgo.stripe.terminal

import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import org.junit.Assert.assertNotEquals
import org.junit.Test

class StripeTerminalPluginDiscoverReadersTest {
    @Test
    fun discoverReadersUsesPromiseReturnTypeNotCallback() {
        val method =
            StripeTerminalPlugin::class.java.getMethod(
                "discoverReaders",
                PluginCall::class.java,
            )
        val annotation = method.getAnnotation(PluginMethod::class.java)
        requireNotNull(annotation) { "discoverReaders must be annotated with @PluginMethod" }
        assertNotEquals(
            "discoverReaders must resolve to the JS promise (default return type), not RETURN_CALLBACK",
            PluginMethod.RETURN_CALLBACK,
            annotation.returnType,
        )
    }
}