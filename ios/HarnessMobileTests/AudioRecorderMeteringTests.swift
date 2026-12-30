import XCTest
@testable import HarnessMobile

final class AudioRecorderMeteringTests: XCTestCase {
    func testNormalizedLevelBelowFloorIsSilence() {
        XCTAssertEqual(AudioRecorderMetering.normalizedLevel(fromDecibels: -80), 0)
        XCTAssertEqual(
            AudioRecorderMetering.normalizedLevel(fromDecibels: AudioRecorderMetering.silenceFloor),
            0
        )
    }

    func testNormalizedLevelAtOrAboveCeilingIsFull() {
        let atCeiling = AudioRecorderMetering.normalizedLevel(
            fromDecibels: AudioRecorderMetering.speechCeiling
        )
        let aboveCeiling = AudioRecorderMetering.normalizedLevel(fromDecibels: -1)
        XCTAssertEqual(atCeiling, 1, accuracy: 0.001)
        XCTAssertEqual(aboveCeiling, 1, accuracy: 0.001)
    }

    func testNormalizedLevelIsMonotonicInRange() {
        let low = AudioRecorderMetering.normalizedLevel(fromDecibels: -45)
        let mid = AudioRecorderMetering.normalizedLevel(fromDecibels: -30)
        let high = AudioRecorderMetering.normalizedLevel(fromDecibels: -18)
        XCTAssertGreaterThan(mid, low)
        XCTAssertGreaterThan(high, mid)
        XCTAssertGreaterThan(low, 0)
        XCTAssertLessThan(high, 1)
    }

    func testSmoothAttackRisesFasterThanReleaseFalls() {
        let from: Float = 0.2
        let up = AudioRecorderMetering.smooth(current: from, toward: 0.8)
        let down = AudioRecorderMetering.smooth(current: from, toward: 0.0)
        let attackDelta = up - from
        let releaseDelta = from - down
        XCTAssertGreaterThan(attackDelta, releaseDelta)
        XCTAssertGreaterThan(up, from)
        XCTAssertLessThan(down, from)
    }

    func testVoiceFloorDropsAtOnceAndRisesSlowly() {
        let dropped = VoiceMetering.trackFloor(-40, average: -55)
        XCTAssertEqual(dropped, -55)
        let risen = VoiceMetering.trackFloor(-55, average: -20)
        XCTAssertEqual(risen, -55 + VoiceMetering.floorRise, accuracy: 0.0001)
    }

    func testVoiceFloorStaysInBounds() {
        XCTAssertEqual(VoiceMetering.trackFloor(-60, average: -120), VoiceMetering.floorMin)
        XCTAssertEqual(VoiceMetering.trackFloor(VoiceMetering.floorMax, average: 0), VoiceMetering.floorMax)
    }

    func testRoomNoiseReadsAsSilenceAndSpeechRises() {
        let floor: Float = -50
        XCTAssertEqual(VoiceMetering.level(average: -43, floor: floor), 0)
        XCTAssertLessThan(VoiceMetering.level(average: -38, floor: floor), 0.1)
        XCTAssertGreaterThan(VoiceMetering.level(average: -30, floor: floor), 0.1)
    }

    func testCloseSpeechLandsMidHeightAndLoudSpeechKeepsHeadroom() {
        let floor: Float = -55
        let talking = VoiceMetering.level(average: -22, floor: floor)
        XCTAssertGreaterThan(talking, 0.35)
        XCTAssertLessThan(talking, 0.65)
        let loud = VoiceMetering.level(average: -10, floor: floor)
        let louder = VoiceMetering.level(average: -4, floor: floor)
        XCTAssertGreaterThan(loud, talking)
        XCTAssertGreaterThan(louder, loud)
        XCTAssertLessThan(louder, 0.95)
    }

    func testVoiceBarsPushNewestFirst() {
        var model = VoiceBarsModel(barCount: 4)
        model.push(0.8)
        model.push(0.2)
        XCTAssertEqual(model.history, [0.2, 0.8, 0, 0])
        model.clear()
        XCTAssertEqual(model.history, [0, 0, 0, 0])
    }

    func testVoiceBarsKeepFullHeightAcrossTheRow() {
        var model = VoiceBarsModel(barCount: 5)
        for _ in 0 ..< 5 { model.push(0.6) }
        for index in 0 ..< 5 {
            XCTAssertEqual(model.height(at: index), 0.6)
        }
        XCTAssertEqual(model.height(at: 5), 0)
    }
}
