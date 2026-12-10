package app.capgo.stripe.terminal.helper

import com.stripe.stripeterminal.external.models.TestReaderUpdate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class StripeTerminalSdkMappersTest {
    @Test
    fun mapSimulateReaderUpdate_noneReturnsNull() {
        assertNull(StripeTerminalSdkMappers.mapSimulateReaderUpdate("NONE"))
    }

    @Test
    fun mapSimulateReaderUpdate_lowBatteryIsSupported() {
        val update = StripeTerminalSdkMappers.mapSimulateReaderUpdate("LOW_BATTERY")
        assertNotNull(update)
        assertEquals(
            TestReaderUpdate.TestReaderUpdateType.LOW_BATTERY,
            update!!.updateType
        )
    }

    @Test
    fun mapSimulatedCardType_unknownDoesNotThrow() {
        StripeTerminalSdkMappers.mapSimulatedCardType("NOT_A_REAL_CARD")
    }
}