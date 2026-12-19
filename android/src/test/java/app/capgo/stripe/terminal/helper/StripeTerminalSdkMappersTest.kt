package app.capgo.stripe.terminal.helper

import com.stripe.stripeterminal.external.models.ReaderSoftwareUpdate
import com.stripe.stripeterminal.external.models.TestReaderUpdate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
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

    @Test
    fun defaultPendingTestReaderUpdate_matchesSdk56SimulatorDefault() {
        val update = StripeTerminalSdkMappers.defaultPendingTestReaderUpdate()
        assertNotNull(update)
        assertEquals(
            TestReaderUpdate.TestReaderUpdateType.AVAILABLE,
            update!!.updateType
        )
    }

    @Test
    fun applySimulatorConfiguration_omittedUpdateDefaultsToUpdateAvailable() {
        val update = StripeTerminalSdkMappers.applySimulatorConfiguration(null) {}
        assertNotNull(update)
        assertEquals(
            TestReaderUpdate.TestReaderUpdateType.AVAILABLE,
            update!!.updateType
        )
    }

    @Test
    fun applySimulatorConfiguration_explicitNoneStillReturnsNull() {
        assertNull(StripeTerminalSdkMappers.applySimulatorConfiguration("NONE") {})
    }

    @Test
    fun applySimulatorConfiguration_sdkFailureKeepsPreviousPendingUpdate() {
        val previous = TestReaderUpdate.lowBattery()
        var pending: TestReaderUpdate? = previous

        assertThrows(IllegalStateException::class.java) {
            pending =
                StripeTerminalSdkMappers.applySimulatorConfiguration("REQUIRED") {
                    throw IllegalStateException("Terminal not initialized")
                }
        }

        assertSame(previous, pending)
    }

    @Test
    fun testReaderUpdateForConnection_liveModeIsNull() {
        val pending = TestReaderUpdate.required(
            setOf(ReaderSoftwareUpdate.UpdateComponent.FIRMWARE)
        )
        assertNull(StripeTerminalSdkMappers.testReaderUpdateForConnection(false, pending))
        assertNull(StripeTerminalSdkMappers.testReaderUpdateForConnection(null, pending))
    }

    @Test
    fun testReaderUpdateForConnection_testModeKeepsPendingUpdate() {
        val pending = TestReaderUpdate.lowBattery()
        assertSame(pending, StripeTerminalSdkMappers.testReaderUpdateForConnection(true, pending))
    }
}
