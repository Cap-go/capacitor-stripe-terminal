package app.capgo.stripe.terminal.helper

import com.stripe.stripeterminal.external.models.ReaderSoftwareUpdate
import com.stripe.stripeterminal.external.models.SimulatedCard
import com.stripe.stripeterminal.external.models.SimulatedCardType
import com.stripe.stripeterminal.external.models.TestReaderUpdate

object StripeTerminalSdkMappers {
    private val defaultUpdateComponents: Set<ReaderSoftwareUpdate.UpdateComponent> =
        setOf(ReaderSoftwareUpdate.UpdateComponent.FIRMWARE)

    fun mapSimulatedCardType(cardTypeName: String): SimulatedCard {
        val cardType =
            SimulatedCardType.entries.find { it.name == cardTypeName }
                ?: SimulatedCardType.VISA
        return SimulatedCard(cardType)
    }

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
}