package app.capgo.stripe.terminal.helper

import com.stripe.stripeterminal.external.models.ReaderSoftwareUpdate
import com.stripe.stripeterminal.external.models.SimulatedCard
import com.stripe.stripeterminal.external.models.SimulatedCardType
import com.stripe.stripeterminal.external.models.TestReaderUpdate

object StripeTerminalSdkMappers {
    const val DEFAULT_SIMULATOR_UPDATE = "UPDATE_AVAILABLE"

    private val defaultUpdateComponents: Set<ReaderSoftwareUpdate.UpdateComponent> =
        setOf(ReaderSoftwareUpdate.UpdateComponent.FIRMWARE)

    fun mapSimulatedCardType(cardTypeName: String): SimulatedCard {
        val cardType =
            SimulatedCardType.entries.find { it.name == cardTypeName }
                ?: SimulatedCardType.VISA
        return SimulatedCard(cardType)
    }

    fun defaultPendingTestReaderUpdate(): TestReaderUpdate? =
        mapSimulateReaderUpdate(DEFAULT_SIMULATOR_UPDATE)

    fun mapSimulateReaderUpdate(updateName: String?): TestReaderUpdate? {
        if (updateName == null) {
            return null
        }

        return when (updateName) {
            "UPDATE_AVAILABLE" ->
                TestReaderUpdate.available(defaultUpdateComponents)
            "REQUIRED" ->
                TestReaderUpdate.required(defaultUpdateComponents)
            "RANDOM" -> TestReaderUpdate.random()
            "LOW_BATTERY" -> TestReaderUpdate.lowBattery()
            "LOW_BATTERY_SUCCEED_CONNECT" -> TestReaderUpdate.lowBatterySucceedConnect()
            "NONE" -> null
            else -> null
        }
    }

    /**
     * Maps the requested simulator update (defaulting to UPDATE_AVAILABLE when omitted),
     * runs the SDK configuration, and only returns the update once that succeeds.
     * If [applySdkConfig] throws, the exception propagates and the caller keeps its previous value.
     */
    fun applySimulatorConfiguration(
        updateName: String?,
        applySdkConfig: () -> Unit
    ): TestReaderUpdate? {
        val update = mapSimulateReaderUpdate(updateName ?: DEFAULT_SIMULATOR_UPDATE)
        applySdkConfig()
        return update
    }

    /**
     * Simulated reader updates are only valid for test (simulator) connections.
     * Live readers reject a non-null testReaderUpdate, so return null outside test mode.
     */
    fun testReaderUpdateForConnection(
        isTest: Boolean?,
        pendingUpdate: TestReaderUpdate?
    ): TestReaderUpdate? = if (isTest == true) pendingUpdate else null
}
