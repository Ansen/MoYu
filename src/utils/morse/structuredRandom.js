export const GENERATOR_MODE = { 
    NUMBERS: 'numbers', 
    LETTERS: 'letters',
    MIXED: 'mixed',
    CALLSIGNS: 'callsigns',
    CUSTOM: 'custom'
};
import { charToMorse } from './morse.js'

export const STRUCTURED_RANDOM_GROUP_LENGTH = {
    [GENERATOR_MODE.NUMBERS]: 4,
    [GENERATOR_MODE.LETTERS]: 5,
    [GENERATOR_MODE.MIXED]: 5,
    [GENERATOR_MODE.CALLSIGNS]: 5,
}

const DIGIT_BASE_WEIGHTS = Object.freeze({
    '0': 0.944,
    '1': 0.917,
    '2': 0.942,
    '3': 1.083,
    '4': 1.053,
    '5': 1.003,
    '6': 1.069,
    '7': 1.083,
    '8': 0.944,
    '9': 0.961,
})

const LETTER_BASE_WEIGHTS = Object.freeze({
    a: 0.983,
    b: 1.056,
    c: 1.056,
    d: 1.009,
    e: 1.009,
    f: 0.931,
    g: 0.952,
    h: 1.051,
    i: 1.019,
    j: 0.988,
    k: 1.009,
    l: 1.025,
    m: 1.030,
    n: 0.863,
    o: 1.087,
    p: 1.035,
    q: 1.119,
    r: 1.009,
    s: 0.999,
    t: 0.884,
    u: 1.025,
    v: 1.019,
    w: 0.999,
    x: 0.884,
    y: 1.046,
    z: 0.915,
})

const MIXED_BASE_WEIGHTS = Object.freeze({
    ...DIGIT_BASE_WEIGHTS,
    ...LETTER_BASE_WEIGHTS
})

const STRUCTURED_RANDOM_PROFILES = Object.freeze({
    [GENERATOR_MODE.NUMBERS]: {
        pool: '0123456789'.split(''),
        baseWeights: DIGIT_BASE_WEIGHTS,
        charsPerGroup: 4,
        allowAdjacentDuplicate: false,
        repeatPenalty: 2.1,
        samePrefixPenalty: 0.55,
        targetDurationPerGroup: 55.5,
        targetDotCountPerGroup: 10.26,
        temperature: 0.8,
    },
    [GENERATOR_MODE.LETTERS]: {
        pool: 'abcdefghijklmnopqrstuvwxyz'.split(''),
        baseWeights: LETTER_BASE_WEIGHTS,
        charsPerGroup: 5,
        allowAdjacentDuplicate: true,
        repeatPenalty: 0.15,
        samePrefixPenalty: 0.2,
        targetDurationPerGroup: 41.4,
        targetDotCountPerGroup: 8.5,
        temperature: 1.05,
    },
    [GENERATOR_MODE.MIXED]: {
        pool: '0123456789abcdefghijklmnopqrstuvwxyz'.split(''),
        baseWeights: MIXED_BASE_WEIGHTS,
        charsPerGroup: 5,
        allowAdjacentDuplicate: false,
        repeatPenalty: 1.8,
        samePrefixPenalty: 0.5,
        targetDurationPerGroup: 48.0,
        targetDotCountPerGroup: 9.5,
        temperature: 1.25,
    },
})

const MORSE_METADATA_CACHE = new Map()

export function isStructuredRandomMode(mode) {
    return mode === GENERATOR_MODE.NUMBERS || mode === GENERATOR_MODE.LETTERS || mode === GENERATOR_MODE.MIXED || mode === GENERATOR_MODE.CALLSIGNS || mode === GENERATOR_MODE.CUSTOM
}

export function getStructuredGroupLength(mode, fallback = 4) {
    return STRUCTURED_RANDOM_GROUP_LENGTH[mode] || fallback
}

function shuffle(items, random = Math.random) {
    const out = [...items]
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1))
        const tmp = out[i]
        out[i] = out[j]
        out[j] = tmp
    }
    return out
}

function getProfile(mode, config = {}) {
    if (mode === GENERATOR_MODE.CUSTOM || config.customProfile) {
        const rawPool = config.pool && config.pool.length > 0 ? config.pool : '0123456789abcdefghijklmnopqrstuvwxyz';
        const pool = Array.isArray(rawPool) ? rawPool : String(rawPool).split('');
        const charsPerGroup = Number(config.charsPerGroup) || 4;
        const baseWeights = {};
        pool.forEach(ch => {
            baseWeights[ch] = DIGIT_BASE_WEIGHTS[ch] || LETTER_BASE_WEIGHTS[ch] || 1;
        });
        return {
            pool,
            baseWeights,
            charsPerGroup,
            allowAdjacentDuplicate: config.allowAdjacentDuplicate ?? false,
            repeatPenalty: 1.4,
            samePrefixPenalty: 0.45,
            targetDurationPerGroup: charsPerGroup * 11.5,
            targetDotCountPerGroup: charsPerGroup * 2.3,
            temperature: 0.95,
        };
    }
    return STRUCTURED_RANDOM_PROFILES[mode] || null
}

function getMorseMetadata(char) {
    const key = String(char || '').toUpperCase()
    if (MORSE_METADATA_CACHE.has(key)) {
        return MORSE_METADATA_CACHE.get(key)
    }

    const morse = charToMorse(key) || ''
    const dotCount = [...morse].filter(symbol => symbol === '.').length
    const dashCount = morse.length - dotCount
    const runMatches = morse.match(/\.+|-+/g) || []
    const durationUnits = [...morse].reduce((sum, symbol) => sum + (symbol === '.' ? 1 : 3), 0)
        + Math.max(0, morse.length - 1)
    const metadata = {
        char: key,
        morse,
        symbolCount: morse.length,
        dotCount,
        dashCount,
        durationUnits,
        startsWith: morse[0] || '',
        endsWith: morse[morse.length - 1] || '',
        runCount: runMatches.length,
        switchCount: Math.max(0, runMatches.length - 1),
        balance: dotCount - dashCount,
    }

    MORSE_METADATA_CACHE.set(key, metadata)
    return metadata
}

function buildWeights(profile, config) {
    const weights = new Map(
        profile.pool.map(char => [char, profile.baseWeights[char] || 1]),
    )
    const { enableTargetChars, targetChars, targetWeight = 3 } = config

    if (!enableTargetChars || typeof targetChars !== 'string' || targetWeight <= 1) {
        return weights
    }

    const poolSet = new Set(profile.pool)
    const uniqueTargets = new Set(targetChars.toLowerCase().split(''))
    for (const char of uniqueTargets) {
        if (!poolSet.has(char)) continue
        weights.set(char, (weights.get(char) || 1) * targetWeight)
    }

    return weights
}

function buildQuotaCounts(pool, totalChars, weights, random = Math.random, maxAllowedDigits = Infinity, minRequiredDigits = 0) {
    if (totalChars <= 0) {
        return new Map(pool.map(char => [char, 0]))
    }

    const totalWeight = pool.reduce((sum, char) => sum + (weights.get(char) || 1), 0)
    const quotas = pool.map(char => {
        const exact = totalChars * (weights.get(char) || 1) / totalWeight
        const count = Math.floor(exact)
        return {
            char,
            count,
            remainder: exact - count,
            isDigit: /[0-9]/.test(char),
        }
    })

    let assigned = quotas.reduce((sum, item) => sum + item.count, 0)
    const byRemainder = shuffle(quotas, random).sort((a, b) => b.remainder - a.remainder)
    for (let i = 0; assigned < totalChars; i++, assigned++) {
        byRemainder[i % byRemainder.length].count++
    }

    let currentTotalDigits = quotas.filter(q => q.isDigit).reduce((sum, q) => sum + q.count, 0)

    // 保障最小数字配额
    if (minRequiredDigits > 0 && currentTotalDigits < minRequiredDigits) {
        let deficit = minRequiredDigits - currentTotalDigits
        const nonDigitQuotas = quotas.filter(q => !q.isDigit && q.count > 0)
        const digitQuotas = quotas.filter(q => q.isDigit)
        let dIdx = 0
        while (deficit > 0 && nonDigitQuotas.length > 0 && digitQuotas.length > 0) {
            nonDigitQuotas.sort((a, b) => b.count - a.count)
            if (nonDigitQuotas[0].count > 0) {
                nonDigitQuotas[0].count--
                digitQuotas[dIdx % digitQuotas.length].count++
                dIdx++
                deficit--
            } else {
                break
            }
        }
    }

    currentTotalDigits = quotas.filter(q => q.isDigit).reduce((sum, q) => sum + q.count, 0)
    if (Number.isFinite(maxAllowedDigits) && currentTotalDigits > maxAllowedDigits) {
        let excessDigits = currentTotalDigits - maxAllowedDigits
        const digitQuotas = quotas.filter(q => q.isDigit && q.count > 0)
        while (excessDigits > 0 && digitQuotas.length > 0) {
            digitQuotas.sort((a, b) => b.count - a.count)
            digitQuotas[0].count--
            excessDigits--
        }

        const nonDigitQuotas = quotas.filter(q => !q.isDigit)
        if (nonDigitQuotas.length > 0) {
            let toDistribute = currentTotalDigits - maxAllowedDigits
            let idx = 0
            while (toDistribute > 0) {
                nonDigitQuotas[idx % nonDigitQuotas.length].count++
                idx++
                toDistribute--
            }
        }
    }

    return new Map(quotas.map(item => [item.char, item.count]))
}

function sumRemaining(counts) {
    let total = 0
    for (const value of counts.values()) {
        total += value
    }
    return total
}

function countOccurrences(items, target) {
    let count = 0
    for (const item of items) {
        if (item === target) count++
    }
    return count
}

function hasNonAdjacentAlternative(candidates, previousChar) {
    return candidates.some(char => char !== previousChar)
}

function listCandidates(counts, previousChar, allowAdjacentDuplicate, currentDigitCount = 0, maxDigitsPerGroup = null, isMixed = false, position = null, charsPerGroup = null, minDigitsPerGroup = 0, targetDigitSlots = null) {
    const candidates = []
    const isBoundary = isMixed && charsPerGroup >= 3 && (position === 0 || position === charsPerGroup - 1)
    
    // 如果指定了目标数字槽位
    const hasTargetDigitSlots = Boolean(targetDigitSlots && targetDigitSlots.size > 0)
    const isTargetDigitSlot = Boolean(hasTargetDigitSlots && targetDigitSlots.has(position))
    const isForbiddenDigitSlot = Boolean(hasTargetDigitSlots && !targetDigitSlots.has(position))

    // 当未指定目标数字槽位时，若到了最后几个内部有效槽位且数字未达下限，则必须选数字
    // 若已指定目标数字槽位，则严格以 targetDigitSlots 为准，避免倒数第二位与末位目标槽位冲突导致空候选与指数回溯
    const isInterior = position > 0 && position < charsPerGroup - 1
    const mustBeDigit = isTargetDigitSlot || (!hasTargetDigitSlots && isMixed && charsPerGroup >= 3 && minDigitsPerGroup > 0 && isInterior &&
        currentDigitCount < minDigitsPerGroup && 
        ((charsPerGroup - 1 - position) <= (minDigitsPerGroup - currentDigitCount)))

    for (const [char, count] of counts.entries()) {
        if (count > 0) {
            // 混合组首尾两端不出数字（若明确指定了该目标槽位则不受此限制）
            if (isBoundary && !isTargetDigitSlot && /[0-9]/.test(char)) {
                continue
            }
            if (isForbiddenDigitSlot && /[0-9]/.test(char)) {
                continue
            }
            if (mustBeDigit && !/[0-9]/.test(char)) {
                continue
            }
            if (maxDigitsPerGroup !== null && maxDigitsPerGroup !== undefined && /[0-9]/.test(char) && currentDigitCount >= maxDigitsPerGroup) {
                continue
            }
            candidates.push(char)
        }
    }

    if (allowAdjacentDuplicate || !previousChar || !hasNonAdjacentAlternative(candidates, previousChar)) {
        return candidates
    }

    return candidates.filter(char => char !== previousChar)
}

function canCompleteGroup(prefix, counts, remainingSlots, profile, maxDigitsPerGroup = null, charsPerGroup = null, minDigitsPerGroup = 0, targetDigitSlots = null) {
    if (profile.allowAdjacentDuplicate) return true
    if (hasAdjacentDuplicate(prefix)) return false
    if (remainingSlots <= 0) {
        const totalDigits = prefix.filter(ch => /[0-9]/.test(ch)).length
        if (minDigitsPerGroup > 0 && totalDigits < minDigitsPerGroup) return false
        return true
    }

    const currentDigitCount = prefix.filter(ch => /[0-9]/.test(ch)).length
    if (maxDigitsPerGroup !== null && maxDigitsPerGroup !== undefined && currentDigitCount > maxDigitsPerGroup) {
        return false
    }

    const hasDigits = profile.pool.some(c => /[0-9]/.test(c))
    const hasLetters = profile.pool.some(c => /[a-z]/i.test(c))
    const isMixed = hasDigits && hasLetters
    const currentPosition = prefix.length
    const effectiveCharsPerGroup = charsPerGroup || (prefix.length + remainingSlots)

    // 提前校验剩余字符配额，避免在配额耗尽时发生指数级 DFS 回溯
    let availableDigits = 0
    let availableNonDigits = 0
    for (const [char, count] of counts.entries()) {
        if (count <= 0) continue
        if (/[0-9]/.test(char)) {
            availableDigits += count
        } else {
            availableNonDigits += count
        }
    }

    if (availableDigits + availableNonDigits < remainingSlots) {
        return false
    }

    const hasTargetDigitSlots = Boolean(targetDigitSlots && targetDigitSlots.size > 0)
    if (isMixed && hasTargetDigitSlots) {
        let remainingTargetDigits = 0
        for (let s = currentPosition; s < effectiveCharsPerGroup; s++) {
            if (targetDigitSlots.has(s)) {
                remainingTargetDigits++
            }
        }
        const remainingTargetNonDigits = remainingSlots - remainingTargetDigits
        if (availableDigits < remainingTargetDigits || availableNonDigits < remainingTargetNonDigits) {
            return false
        }
        if (maxDigitsPerGroup !== null && maxDigitsPerGroup !== undefined && currentDigitCount + remainingTargetDigits > maxDigitsPerGroup) {
            return false
        }
        if (minDigitsPerGroup > 0 && currentDigitCount + remainingTargetDigits < minDigitsPerGroup) {
            return false
        }
    } else if (minDigitsPerGroup > 0 && isMixed && effectiveCharsPerGroup >= 3) {
        const remainingInteriorSlots = Math.max(0, (effectiveCharsPerGroup - 1) - Math.max(1, currentPosition))
        const digitsNeeded = minDigitsPerGroup - currentDigitCount
        if (digitsNeeded > remainingInteriorSlots || availableDigits < digitsNeeded) {
            return false
        }
    }

    const previousChar = prefix[prefix.length - 1] || ''
    const candidates = listCandidates(counts, previousChar, profile.allowAdjacentDuplicate, currentDigitCount, maxDigitsPerGroup, isMixed, currentPosition, effectiveCharsPerGroup, minDigitsPerGroup, targetDigitSlots)
    for (const candidate of candidates) {
        const currentCount = counts.get(candidate) || 0
        if (currentCount <= 0) continue

        counts.set(candidate, currentCount - 1)
        if (canCompleteGroup([...prefix, candidate], counts, remainingSlots - 1, profile, maxDigitsPerGroup, effectiveCharsPerGroup, minDigitsPerGroup, targetDigitSlots)) {
            counts.set(candidate, currentCount)
            return true
        }
        counts.set(candidate, currentCount)
    }

    return false
}

function filterFeasibleCandidates(candidates, counts, groupChars, profile, charsPerGroup, maxDigitsPerGroup = null, minDigitsPerGroup = 0, targetDigitSlots = null) {
    if (profile.allowAdjacentDuplicate || candidates.length === 0) {
        return candidates
    }

    const previousChar = groupChars[groupChars.length - 1] || ''
    const hasDigits = profile.pool.some(c => /[0-9]/.test(c))
    const hasLetters = profile.pool.some(c => /[a-z]/i.test(c))
    const isMixed = hasDigits && hasLetters
    const currentDigitCount = groupChars.filter(ch => /[0-9]/.test(ch)).length
    const hasTargetDigitSlots = Boolean(targetDigitSlots && targetDigitSlots.size > 0)
    const remainingSlots = charsPerGroup - groupChars.length - 1

    const canSkipBacktracking = !hasAdjacentDuplicate(groupChars)
    if (canSkipBacktracking) {
        const nonAdjacent = previousChar
            ? candidates.filter(c => c !== previousChar && (counts.get(c) || 0) > 0)
            : candidates.filter(c => (counts.get(c) || 0) > 0)

        if (remainingSlots <= 0) {
            const validFinal = (isMixed && minDigitsPerGroup > 0)
                ? nonAdjacent.filter(c => currentDigitCount + (/[0-9]/.test(c) ? 1 : 0) >= minDigitsPerGroup)
                : nonAdjacent
            if (validFinal.length > 0) {
                return validFinal
            }
        } else if (nonAdjacent.length > 0) {
            let availableDigits = 0
            let distinctDigits = 0
            let maxDigitCount = 0
            let availableNonDigits = 0
            let distinctNonDigits = 0
            let maxNonDigitCount = 0

            for (const [char, count] of counts.entries()) {
                if (count <= 0) continue
                if (/[0-9]/.test(char)) {
                    availableDigits += count
                    distinctDigits++
                    if (count > maxDigitCount) maxDigitCount = count
                } else {
                    availableNonDigits += count
                    distinctNonDigits++
                    if (count > maxNonDigitCount) maxNonDigitCount = count
                }
            }

            if (isMixed && hasTargetDigitSlots) {
                const position = groupChars.length
                const isTargetSlot = targetDigitSlots.has(position)
                let remainingTargetDigits = 0
                for (let s = position + 1; s < charsPerGroup; s++) {
                    if (targetDigitSlots.has(s)) {
                        remainingTargetDigits++
                    }
                }
                const remainingTargetNonDigits = remainingSlots - remainingTargetDigits
                const digitsAfterPick = currentDigitCount + (isTargetSlot ? 1 : 0)
                const minOk = minDigitsPerGroup <= 0 || (digitsAfterPick + remainingTargetDigits >= minDigitsPerGroup)
                const maxOk = maxDigitsPerGroup === null || maxDigitsPerGroup === undefined || (digitsAfterPick + remainingTargetDigits <= maxDigitsPerGroup)
                const remDigitsAvail = availableDigits - (isTargetSlot ? 1 : 0)
                const remNonDigitsAvail = availableNonDigits - (isTargetSlot ? 0 : 1)
                const digitsOk = remainingTargetDigits === 0 || (
                    distinctDigits >= 3 &&
                    remDigitsAvail >= remainingTargetDigits &&
                    (remDigitsAvail - maxDigitCount) >= Math.floor(remainingTargetDigits / 2) + 1
                )
                const nonDigitsOk = remainingTargetNonDigits === 0 || (
                    distinctNonDigits >= 3 &&
                    remNonDigitsAvail >= remainingTargetNonDigits &&
                    (remNonDigitsAvail - maxNonDigitCount) >= Math.floor(remainingTargetNonDigits / 2) + 1
                )
                if (minOk && maxOk && digitsOk && nonDigitsOk) {
                    return nonAdjacent
                }
            } else if (!isMixed) {
                const totalAvailable = availableDigits + availableNonDigits
                const totalDistinct = distinctDigits + distinctNonDigits
                const totalMaxSingle = Math.max(maxDigitCount, maxNonDigitCount)
                if (
                    totalDistinct >= 3 &&
                    (totalAvailable - 1) >= remainingSlots &&
                    ((totalAvailable - 1) - totalMaxSingle) >= Math.floor(remainingSlots / 2) + 1
                ) {
                    return nonAdjacent
                }
            }
        }
    }

    const feasible = candidates.filter(candidate => {
        const currentCount = counts.get(candidate) || 0
        if (currentCount <= 0) return false

        counts.set(candidate, currentCount - 1)
        const ok = canCompleteGroup([...groupChars, candidate], counts, remainingSlots, profile, maxDigitsPerGroup, charsPerGroup, minDigitsPerGroup, targetDigitSlots)
        counts.set(candidate, currentCount)
        return ok
    })

    if (feasible.length > 0) {
        return feasible
    }

    const position = groupChars.length
    const isBoundary = isMixed && charsPerGroup >= 3 && (position === 0 || position === charsPerGroup - 1)
    const isTargetDigitSlot = Boolean(hasTargetDigitSlots && targetDigitSlots.has(position))
    const isForbiddenDigitSlot = Boolean(hasTargetDigitSlots && !targetDigitSlots.has(position))

    const reserveCounts = new Map(profile.pool.map(char => [char, charsPerGroup]))
    const emergencyCandidates = profile.pool
        .filter(candidate => profile.allowAdjacentDuplicate || candidate !== previousChar)
        .filter(candidate => {
            if (isBoundary && !isTargetDigitSlot && /[0-9]/.test(candidate)) {
                return false
            }
            if (isForbiddenDigitSlot && /[0-9]/.test(candidate)) {
                return false
            }
            if (isTargetDigitSlot && !/[0-9]/.test(candidate)) {
                return false
            }
            if (maxDigitsPerGroup !== null && maxDigitsPerGroup !== undefined && /[0-9]/.test(candidate) && currentDigitCount >= maxDigitsPerGroup) {
                return false
            }
            const prevReserve = reserveCounts.get(candidate) || 0
            reserveCounts.set(candidate, Math.max(0, prevReserve - 1))
            const ok = canCompleteGroup([...groupChars, candidate], reserveCounts, remainingSlots, profile, maxDigitsPerGroup, charsPerGroup, minDigitsPerGroup, targetDigitSlots)
            reserveCounts.set(candidate, prevReserve)
            return ok
        })

    return emergencyCandidates.length > 0 ? emergencyCandidates : candidates
}

function commonPrefixLength(chars, previousGroup) {
    if (!previousGroup) return 0
    let matched = 0
    while (matched < chars.length && matched < previousGroup.length && chars[matched] === previousGroup[matched]) {
        matched++
    }
    return matched
}

function wouldCreateSimpleSequence(group, candidate) {
    if (!/^[0-9]$/.test(candidate)) return false

    const values = [...group, candidate].map(char => Number(char))
    const length = values.length
    if (length < 2) return false

    const step = values[length - 1] - values[length - 2]
    if (Math.abs(step) === 1) {
        return true
    }

    if (length < 3) return false

    const prevStep = values[length - 2] - values[length - 3]
    return prevStep === step && Math.abs(step) <= 1
}

function wouldCreateMonotoneDurationRun(groupMetas, candidateMeta) {
    if (groupMetas.length < 2) return false
    const a = groupMetas[groupMetas.length - 2].durationUnits
    const b = groupMetas[groupMetas.length - 1].durationUnits
    const c = candidateMeta.durationUnits

    return (a < b && b < c) || (a > b && b > c)
}

function isDigitChar(ch) {
    if (!ch) return false
    const code = ch.charCodeAt(0)
    return code >= 48 && code <= 57
}

function isLetterChar(ch) {
    if (!ch) return false
    const code = ch.charCodeAt(0)
    return (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}

function recentTailIncludes(arr, tailLen, value) {
    const start = Math.max(0, arr.length - tailLen)
    for (let i = arr.length - 1; i >= start; i--) {
        if (arr[i] === value) return true
    }
    return false
}

function equalsGroupWithCandidate(previousGroup, groupChars, candidate) {
    if (!previousGroup) return false
    const len = groupChars.length
    if (previousGroup.length !== len + 1) return false
    if (previousGroup[len] !== candidate) return false
    for (let i = 0; i < len; i++) {
        if (previousGroup[i] !== groupChars[i]) return false
    }
    return true
}

function maxRepeatedCount(chars, candidate) {
    // groupChars 通常仅 0..4 个字符，纯索引循环可避免临时 Map 与数组展开分配
    let maxCount = 1
    let candidateCount = 1
    const len = chars.length
    for (let i = 0; i < len; i++) {
        const ch = chars[i]
        if (ch === candidate) {
            candidateCount++
        }
        let c = 1
        for (let j = i + 1; j < len; j++) {
            if (chars[j] === ch) c++
        }
        if (c > maxCount) maxCount = c
    }
    return candidateCount > maxCount ? candidateCount : maxCount
}

function hasAdjacentDuplicate(chars) {
    for (let i = 1; i < chars.length; i++) {
        if (chars[i] === chars[i - 1]) return true
    }
    return false
}

function sampleValidPermutations(chars, {
    isMixed = false,
    previousGroup = '',
    allowAdjacentDuplicate = false,
    random = Math.random,
    maxResults = 32,
    maxAttempts = 64,
} = {}) {
    const results = []
    const seen = new Set()

    const isAcceptable = (candidate) => {
        if (!allowAdjacentDuplicate && hasAdjacentDuplicate(candidate)) return false
        if (isMixed && (/[0-9]/.test(candidate[0]) || /[0-9]/.test(candidate[candidate.length - 1]))) return false
        if (previousGroup && candidate.join('') === previousGroup) return false
        return true
    }

    for (let attempt = 0; attempt < maxAttempts && results.length < maxResults; attempt++) {
        const candidate = shuffle(chars, random)
        if (!isAcceptable(candidate)) continue
        const key = candidate.join('')
        if (!seen.has(key)) {
            seen.add(key)
            results.push(candidate)
        }
    }

    if (results.length > 0) {
        return results
    }

    // 采样全未命中时运行严格有界回溯（常数上限，杜绝任何组长的 O(n!) OOM）
    const counts = new Map()
    for (const char of chars) {
        counts.set(char, (counts.get(char) || 0) + 1)
    }

    const boundedResults = []
    const path = []
    const pool = [...counts.keys()].sort()
    const maxBoundedResults = 16
    const maxVisits = 256
    let visits = 0

    function backtrack() {
        if (boundedResults.length >= maxBoundedResults || visits >= maxVisits) return
        visits++

        const pos = path.length
        if (pos === chars.length) {
            if (!previousGroup || path.join('') !== previousGroup) {
                boundedResults.push([...path])
            }
            return
        }

        const prevChar = pos > 0 ? path[pos - 1] : ''
        const isEdge = isMixed && (pos === 0 || pos === chars.length - 1)

        for (const char of pool) {
            if (boundedResults.length >= maxBoundedResults || visits >= maxVisits) return
            const remaining = counts.get(char) || 0
            if (remaining <= 0) continue
            if (!allowAdjacentDuplicate && prevChar && char === prevChar) continue
            if (isEdge && /[0-9]/.test(char)) continue

            counts.set(char, remaining - 1)
            path.push(char)
            backtrack()
            path.pop()
            counts.set(char, remaining)
        }
    }

    backtrack()
    return boundedResults
}

function scoreGroupPermutation(chars, previousGroup, profile) {
    const metas = chars.map(char => getMorseMetadata(char))
    let score = 0

    const hasLetters = chars.some(c => /[a-z]/i.test(c))
    const hasDigits = chars.some(c => /[0-9]/.test(c))
    const isMixed = hasLetters && hasDigits && chars.length >= 3

    // 混合组首尾两端严格不出数字
    if (isMixed) {
        if (/[0-9]/.test(chars[0])) score -= 1000
        if (/[0-9]/.test(chars[chars.length - 1])) score -= 1000
    }

    // Anti-column correlation with previous group (避免相邻组同位置出现相同字符或同为数字)
    if (previousGroup) {
        chars.forEach((c, idx) => {
            if (previousGroup[idx] === c) score -= 8.0
            if (/[0-9]/.test(c) && /[0-9]/.test(previousGroup[idx])) score -= 2.5
        })
    }

    for (let i = 1; i < metas.length; i++) {
        const prev = metas[i - 1]
        const current = metas[i]
        score += Math.abs(current.dotCount - prev.dotCount) * 0.5
        score += Math.abs(current.durationUnits - prev.durationUnits) * 0.05
        if (chars[i] === chars[i - 1]) score -= 10
    }

    const totalDots = metas.reduce((sum, meta) => sum + meta.dotCount, 0)
    const totalDuration = metas.reduce((sum, meta) => sum + meta.durationUnits, 0)
    const distinctStarts = new Set(metas.map(meta => meta.startsWith)).size
    const distinctDots = new Set(metas.map(meta => meta.dotCount)).size

    score -= Math.abs(totalDots - profile.targetDotCountPerGroup) * 0.05
    score -= Math.abs(totalDuration - profile.targetDurationPerGroup) * 0.03
    if (distinctStarts === 1) score -= 0.5
    if (distinctDots <= 2) score -= 0.4

    if (previousGroup && previousGroup === chars.join('')) {
        score -= 100
    }

    return score
}

function normalizeGroupOrder(group, previousGroup, profile, random = Math.random, minDigitsPerGroup = 0) {
    if (!group || group.length <= 1) return group

    const hasLetters = group.some(c => /[a-z]/i.test(c))
    const hasDigits = group.some(c => /[0-9]/.test(c))
    const isMixed = hasLetters && hasDigits && group.length >= 3
    const digitCount = group.filter(c => /[0-9]/.test(c)).length

    const hasBadDigitPlacement = isMixed && (
        /[0-9]/.test(group[0]) || 
        /[0-9]/.test(group[group.length - 1]) ||
        (minDigitsPerGroup > 0 && digitCount < minDigitsPerGroup)
    )

    const needsAdjacentRepair = !profile.allowAdjacentDuplicate && hasAdjacentDuplicate(group)
    const isRepeatedGroup = Boolean(previousGroup && group.join('') === previousGroup)

    if (!needsAdjacentRepair && !isRepeatedGroup && !hasBadDigitPlacement) {
        return group
    }

    const permutations = sampleValidPermutations(group, {
        isMixed,
        previousGroup,
        allowAdjacentDuplicate: Boolean(profile.allowAdjacentDuplicate),
        random,
        maxResults: 32,
        maxAttempts: 64,
    })

    if (permutations.length === 0) {
        return group
    }

    const scored = permutations.map(candidate => ({
        candidate,
        score: scoreGroupPermutation(candidate, previousGroup, profile) + (random() - 0.5) * 0.05,
    }))
    scored.sort((a, b) => b.score - a.score)
    return scored[0].candidate
}

function scoreSharedCandidate({
    profile,
    candidate,
    candidateMeta,
    counts,
    remainingTotal,
    groupChars,
    groupMetas,
    previousMeta,
    previousGroup,
    prefixLength,
    position,
    charsPerGroup,
}) {
    const resolvedCandidateMeta = candidateMeta || getMorseMetadata(candidate)
    const resolvedPreviousMeta = previousMeta !== undefined
        ? previousMeta
        : (groupChars.length > 0 ? getMorseMetadata(groupChars[groupChars.length - 1]) : null)
    const resolvedGroupMetas = groupMetas || groupChars.map(char => getMorseMetadata(char))
    const repeatedCount = countOccurrences(groupChars, candidate)
    const resolvedPrefixLen = prefixLength !== undefined ? prefixLength : commonPrefixLength(groupChars, previousGroup)
    const exactPrefixMatch = Boolean(previousGroup)
        && resolvedPrefixLen === position
        && previousGroup[position] === candidate

    let score = ((counts.get(candidate) || 0) / Math.max(1, remainingTotal)) * 6

    if (resolvedPreviousMeta) {
        const durationDelta = Math.abs(resolvedCandidateMeta.durationUnits - resolvedPreviousMeta.durationUnits)
        score += Math.min(durationDelta, 10) * 0.08
    }

    if (repeatedCount > 0) {
        score -= repeatedCount * profile.repeatPenalty
    }

    if (exactPrefixMatch) {
        score -= profile.samePrefixPenalty * (position + 1)
        if (position === charsPerGroup - 1) {
            score -= 100
        }
    }

    return {
        score,
        candidateMeta: resolvedCandidateMeta,
        groupMetas: resolvedGroupMetas,
        previousMeta: resolvedPreviousMeta,
    }
}

function scoreNumberCandidate(context, shared) {
    const {
        profile,
        candidate,
        groupChars,
        position,
        charsPerGroup,
        previousGroup,
        groupDotTotal,
        groupDurationTotal,
    } = context
    const { candidateMeta, groupMetas, previousMeta } = shared

    let score = shared.score

    if (previousMeta) {
        const dotDelta = Math.abs(candidateMeta.dotCount - previousMeta.dotCount)
        const durationDelta = Math.abs(candidateMeta.durationUnits - previousMeta.durationUnits)

        score += dotDelta * 0.9
        score += Math.min(durationDelta, 8) * 0.12

        if (candidateMeta.startsWith === previousMeta.startsWith) score -= 0.55
        if (candidateMeta.endsWith === previousMeta.endsWith) score -= 0.2
        if (dotDelta === 0) score -= 0.7
    }

    let hasSameDot = false
    let hasSameDuration = false
    let hasSameStart = false
    for (let i = 0; i < groupMetas.length; i++) {
        const meta = groupMetas[i]
        if (meta.dotCount === candidateMeta.dotCount) hasSameDot = true
        if (meta.durationUnits === candidateMeta.durationUnits) hasSameDuration = true
        if (meta.startsWith === candidateMeta.startsWith) hasSameStart = true
    }

    if (hasSameDot) score -= 0.45
    else score += 0.45

    if (hasSameDuration) score -= 0.25
    if (hasSameStart) score -= 0.08

    if (wouldCreateSimpleSequence(groupChars, candidate)) score -= 1.4
    if (wouldCreateMonotoneDurationRun(groupMetas, candidateMeta)) score -= 0.85

    const baseDotTotal = groupDotTotal !== undefined
        ? groupDotTotal
        : groupMetas.reduce((sum, meta) => sum + meta.dotCount, 0)
    const dotTotal = baseDotTotal + candidateMeta.dotCount
    const expectedDotTotal = profile.targetDotCountPerGroup * ((position + 1) / charsPerGroup)
    score -= Math.abs(dotTotal - expectedDotTotal) * 0.08

    if (position === charsPerGroup - 1) {
        const baseDuration = groupDurationTotal !== undefined
            ? groupDurationTotal
            : groupMetas.reduce((sum, meta) => sum + meta.durationUnits, 0)
        const totalDuration = baseDuration + candidateMeta.durationUnits

        let distinctStarts = 1
        let distinctDots = 1
        const firstStart = candidateMeta.startsWith
        const firstDot = candidateMeta.dotCount
        let seenStartOther = false
        let dotMask = 1 << firstDot
        for (let i = 0; i < groupMetas.length; i++) {
            const m = groupMetas[i]
            if (!seenStartOther && m.startsWith !== firstStart) {
                seenStartOther = true
                distinctStarts++
            }
            const bit = 1 << m.dotCount
            if ((dotMask & bit) === 0) {
                dotMask |= bit
                distinctDots++
            }
        }

        score -= Math.abs(totalDuration - profile.targetDurationPerGroup) * 0.05
        if (distinctStarts === 1) score -= 0.9
        if (distinctDots <= 2) score -= 0.7

        if (equalsGroupWithCandidate(previousGroup, groupChars, candidate)) {
            score -= 100
        }
    }

    return score
}

function scoreLetterCandidate(context, shared) {
    const {
        profile,
        candidate,
        groupChars,
        position,
        charsPerGroup,
        previousGroup,
        groupDurationTotal,
    } = context
    const { candidateMeta, groupMetas, previousMeta } = shared

    let score = shared.score

    if (previousMeta) {
        if (candidate === groupChars[groupChars.length - 1]) score -= 0.35
        if (candidateMeta.startsWith === previousMeta.startsWith) score -= 0.12
        if (candidateMeta.endsWith === previousMeta.endsWith) score -= 0.05

        const dotDelta = Math.abs(candidateMeta.dotCount - previousMeta.dotCount)
        const durationDelta = Math.abs(candidateMeta.durationUnits - previousMeta.durationUnits)
        score += Math.min(dotDelta, 3) * 0.18
        score += Math.min(durationDelta, 6) * 0.05
    }

    const nextMaxRepeat = maxRepeatedCount(groupChars, candidate)
    if (nextMaxRepeat >= 3) score -= 0.9
    else if (nextMaxRepeat === 2) score -= 0.05

    if (position === charsPerGroup - 1) {
        const baseDuration = groupDurationTotal !== undefined
            ? groupDurationTotal
            : groupMetas.reduce((sum, meta) => sum + meta.durationUnits, 0)
        const totalDuration = baseDuration + candidateMeta.durationUnits
        const durationPenalty = Math.abs(totalDuration - profile.targetDurationPerGroup) * 0.03

        score -= durationPenalty
        if (equalsGroupWithCandidate(previousGroup, groupChars, candidate)) {
            score -= 100
        }
    }

    return score
}

function scoreMixedCandidate(context, shared) {
    const {
        profile,
        candidate,
        groupChars,
        position,
        charsPerGroup,
        previousGroup,
        hasDigitInGroup,
        recentDigits = [],
        recentStartLetters = [],
        recentEndLetters = [],
        recentDigitPositions = [],
    } = context
    const { candidateMeta, groupMetas, previousMeta } = shared

    let score = shared.score
    const candidateIsDigit = isDigitChar(candidate)

    // 0. Boundary rule: 混合组首尾两端严格不出数字
    if (charsPerGroup >= 3 && candidateIsDigit) {
        if (position === 0 || position === charsPerGroup - 1) {
            return -9999 // 首尾绝不出数字
        }
    }

    // 1. Cross-group digit anti-clustering (强力排斥近期组使用过的数字，促使0-9十个数字全域大范围轮换)
    if (candidateIsDigit) {
        if (recentTailIncludes(recentDigits, 1, candidate)) {
            score -= 8.0 // 严禁上一组刚刚用过的相同数字
        } else if (recentTailIncludes(recentDigits, 3, candidate)) {
            score -= 4.0 // 强力抑制近3组用过的数字
        } else if (recentTailIncludes(recentDigits, 6, candidate)) {
            score -= 1.8 // 适度抑制近6组用过的数字
        }

        // 槽位跳跃：如果上一组数字在第 k 位，本组强烈排斥在同一位放置数字，强制跳跃到其他槽位
        if (recentTailIncludes(recentDigitPositions, 1, position)) {
            score -= 4.0
        } else if (recentTailIncludes(recentDigitPositions, 2, position)) {
            score -= 2.0
        }

        // 内部槽位（1, 2, 3）等概率均分补偿（使数字在第1位、第2位、第3位的出现频次严格呈 1:1:1 完美均等）
        const groupHasDigit = hasDigitInGroup !== undefined
            ? hasDigitInGroup
            : groupChars.some(isDigitChar)
        if (charsPerGroup >= 3 && !groupHasDigit) {
            if (position === 1) {
                score += 0.85
            } else if (position === 2) {
                score += 1.45
            }
        }
    }

    // 2. Cross-group letter anti-clustering (首尾字母防聚集)
    if (position === 0 && recentTailIncludes(recentStartLetters, 2, candidate)) {
        score -= 3.5
    }
    if (position === charsPerGroup - 1 && recentTailIncludes(recentEndLetters, 2, candidate)) {
        score -= 3.5
    }

    // 3. Cross-group anti-column character repetition (避免相邻组同一列出现相同字符)
    if (previousGroup && previousGroup[position]) {
        const prevChar = previousGroup[position]
        if (candidate === prevChar) {
            score -= 4.5 // 强烈惩罚相邻组同一列出现完全相同的字符
        }
        if (candidateIsDigit && isDigitChar(prevChar)) {
            score -= 3.0 // 强烈惩罚连续在同一列出现数字
        }
    }

    // 4. In-group character repetition penalty (组内防重复字符)
    if (groupChars.includes(candidate)) {
        score -= profile.repeatPenalty * 2.0
    }

    // 5. Morse code rhythm transition (电报节拍与点划过渡平滑度)
    if (previousMeta) {
        const dotDelta = Math.abs(candidateMeta.dotCount - previousMeta.dotCount)
        const durationDelta = Math.abs(candidateMeta.durationUnits - previousMeta.durationUnits)

        score += dotDelta * 0.3
        score += Math.min(durationDelta, 8) * 0.04

        if (candidateMeta.startsWith === previousMeta.startsWith) score -= 0.15
        if (candidateMeta.endsWith === previousMeta.endsWith) score -= 0.08
        if (candidate === groupChars[groupChars.length - 1]) score -= 2.0
    }

    for (let i = 0; i < groupMetas.length; i++) {
        if (groupMetas[i].dotCount === candidateMeta.dotCount) {
            score -= 0.1
            break
        }
    }
    if (wouldCreateMonotoneDurationRun(groupMetas, candidateMeta)) score -= 0.3

    if (position === charsPerGroup - 1) {
        if (equalsGroupWithCandidate(previousGroup, groupChars, candidate)) {
            score -= 100
        }
    }

    return score
}

function scoreCandidate(context) {
    const shared = scoreSharedCandidate(context)
    if (context.scorerKind === 'number') {
        return scoreNumberCandidate(context, shared)
    }
    if (context.scorerKind === 'mixed') {
        return scoreMixedCandidate(context, shared)
    }
    if (context.scorerKind === 'letter') {
        return scoreLetterCandidate(context, shared)
    }
    if (context.profile === STRUCTURED_RANDOM_PROFILES[GENERATOR_MODE.NUMBERS]) {
        return scoreNumberCandidate(context, shared)
    }
    const hasDigits = context.profile?.pool?.some(isDigitChar)
    const hasLetters = context.profile?.pool?.some(isLetterChar)
    if (context.profile === STRUCTURED_RANDOM_PROFILES[GENERATOR_MODE.MIXED] || (hasDigits && hasLetters)) {
        return scoreMixedCandidate(context, shared)
    }
    return scoreLetterCandidate(context, shared)
}

function pickCandidate(scoredCandidates, temperature, random = Math.random) {
    const len = scoredCandidates.length
    if (len === 1) {
        return scoredCandidates[0].char
    }

    let maxScore = -Infinity
    for (let i = 0; i < len; i++) {
        const s = scoredCandidates[i].score
        if (s > maxScore) maxScore = s
    }

    const weights = new Array(len)
    let totalWeight = 0
    for (let i = 0; i < len; i++) {
        const w = Math.exp((scoredCandidates[i].score - maxScore) / temperature)
        weights[i] = w
        totalWeight += w
    }

    if (totalWeight <= 0 || !Number.isFinite(totalWeight)) {
        let bestIdx = 0
        for (let i = 1; i < len; i++) {
            if (scoredCandidates[i].score > scoredCandidates[bestIdx].score) bestIdx = i
        }
        return scoredCandidates[bestIdx].char
    }

    let threshold = random() * totalWeight
    for (let i = 0; i < len; i++) {
        threshold -= weights[i]
        if (threshold <= 0) {
            return scoredCandidates[i].char
        }
    }

    return scoredCandidates[len - 1].char
}

function buildGroup({
    profile,
    counts,
    charsPerGroup,
    previousGroup,
    random = Math.random,
    maxDigitsPerGroup = null,
    minDigitsPerGroup = 0,
    specifiedDigitSlots = null,
    recentDigits = [],
    recentStartLetters = [],
    recentEndLetters = [],
    recentDigitPositions = [],
}) {
    const groupChars = []
    const hasDigits = profile.pool.some(isDigitChar)
    const hasLetters = profile.pool.some(isLetterChar)
    const isMixed = hasDigits && hasLetters
    const scorerKind = profile === STRUCTURED_RANDOM_PROFILES[GENERATOR_MODE.NUMBERS]
        ? 'number'
        : (profile === STRUCTURED_RANDOM_PROFILES[GENERATOR_MODE.MIXED] || isMixed ? 'mixed' : 'letter')
    const metaCache = new Map()
    for (let i = 0; i < profile.pool.length; i++) {
        const ch = profile.pool[i]
        metaCache.set(ch, getMorseMetadata(ch))
    }

    // 为混合组分配目标数字槽位
    let targetDigitSlots = null
    if (isMixed && charsPerGroup >= 2 && minDigitsPerGroup > 0) {
        if (specifiedDigitSlots && Array.isArray(specifiedDigitSlots) && specifiedDigitSlots.length > 0) {
            // 用户明确指定了槽位 (0-based)，先去重再裁剪数量
            const validSlots = Array.from(
                new Set(specifiedDigitSlots.filter(s => typeof s === 'number' && s >= 0 && s < charsPerGroup))
            )
            if (validSlots.length > 0) {
                if (maxDigitsPerGroup === 1 && validSlots.length === 1) {
                    targetDigitSlots = new Set(validSlots)
                } else if (maxDigitsPerGroup === null || maxDigitsPerGroup === undefined || validSlots.length <= maxDigitsPerGroup) {
                    targetDigitSlots = new Set(validSlots)
                } else {
                    const shuffledSlots = shuffle([...validSlots], random)
                    targetDigitSlots = new Set(shuffledSlots.slice(0, maxDigitsPerGroup))
                }
            }
        }

        // 默认模式：保持现有的在中间槽位随机离散跳跃
        if (!targetDigitSlots && charsPerGroup >= 3) {
            const interiorSlots = []
            for (let s = 1; s < charsPerGroup - 1; s++) {
                interiorSlots.push(s)
            }
            if (maxDigitsPerGroup === 1) {
                let possibleSlots = interiorSlots.filter(s => !recentDigitPositions.slice(-1).includes(s))
                if (possibleSlots.length === 0) possibleSlots = interiorSlots
                const chosenSlot = possibleSlots[Math.floor(random() * possibleSlots.length)]
                targetDigitSlots = new Set([chosenSlot])
            } else if (maxDigitsPerGroup > 1) {
                const numDigits = Math.min(maxDigitsPerGroup, interiorSlots.length)
                const shuffledSlots = shuffle([...interiorSlots], random)
                targetDigitSlots = new Set(shuffledSlots.slice(0, numDigits))
            }
        }
    }

    const groupMetas = []
    let groupDotTotal = 0
    let groupDurationTotal = 0
    let currentDigitCount = 0

    for (let position = 0; position < charsPerGroup; position++) {
        const previousChar = groupChars[groupChars.length - 1] || ''
        const candidates = filterFeasibleCandidates(
            listCandidates(counts, previousChar, profile.allowAdjacentDuplicate, currentDigitCount, maxDigitsPerGroup, isMixed, position, charsPerGroup, minDigitsPerGroup, targetDigitSlots),
            counts,
            groupChars,
            profile,
            charsPerGroup,
            maxDigitsPerGroup,
            minDigitsPerGroup,
            targetDigitSlots,
        )
        if (candidates.length === 0) break

        const remainingTotal = sumRemaining(counts)
        const previousMeta = groupMetas.length > 0 ? groupMetas[groupMetas.length - 1] : null
        const prefixLength = commonPrefixLength(groupChars, previousGroup)
        const hasDigitInGroup = currentDigitCount > 0
        const scoredCandidates = new Array(candidates.length)
        for (let i = 0; i < candidates.length; i++) {
            const candidate = candidates[i]
            scoredCandidates[i] = {
                char: candidate,
                score: scoreCandidate({
                    profile,
                    scorerKind,
                    candidate,
                    candidateMeta: metaCache.get(candidate) || getMorseMetadata(candidate),
                    counts,
                    remainingTotal,
                    groupChars,
                    groupMetas,
                    previousMeta,
                    previousGroup,
                    prefixLength,
                    groupDotTotal,
                    groupDurationTotal,
                    hasDigitInGroup,
                    position,
                    charsPerGroup,
                    recentDigits,
                    recentStartLetters,
                    recentEndLetters,
                    recentDigitPositions,
                }),
            }
        }

        const picked = pickCandidate(scoredCandidates, profile.temperature, random)
        const pickedMeta = metaCache.get(picked) || getMorseMetadata(picked)
        groupChars.push(picked)
        groupMetas.push(pickedMeta)
        groupDotTotal += pickedMeta.dotCount
        groupDurationTotal += pickedMeta.durationUnits
        if (isDigitChar(picked)) currentDigitCount++
        counts.set(picked, Math.max(0, (counts.get(picked) || 0) - 1))
    }

    // 极端配额耗尽兜底：确保无论任何槽位组合都绝不返回缺位残组
    while (groupChars.length < charsPerGroup && profile.pool.length > 0) {
        const position = groupChars.length
        const previousChar = groupChars[groupChars.length - 1] || ''
        const preferDigit = Boolean(targetDigitSlots && targetDigitSlots.has(position))
        const preferredPool = profile.pool.filter(ch => {
            if (!profile.allowAdjacentDuplicate && ch === previousChar) return false
            if (preferDigit) return /[0-9]/.test(ch)
            if (targetDigitSlots && !targetDigitSlots.has(position)) return !/[0-9]/.test(ch)
            return true
        })
        const fallbackPool = preferredPool.length > 0
            ? preferredPool
            : profile.pool.filter(ch => profile.allowAdjacentDuplicate || ch !== previousChar)
        const activePool = fallbackPool.length > 0 ? fallbackPool : profile.pool
        const fallbackChar = activePool[Math.floor(random() * activePool.length)]
        groupChars.push(fallbackChar)
        counts.set(fallbackChar, Math.max(0, (counts.get(fallbackChar) || 0) - 1))
    }

    if (targetDigitSlots && targetDigitSlots.size > 0) {
        return groupChars
    }

    return normalizeGroupOrder(groupChars, previousGroup, profile, random, minDigitsPerGroup)
}

function repairRepeatedGroup(group, previousGroup, counts, profile, random = Math.random, maxDigitsPerGroup = null, minDigitsPerGroup = 0, recentDigits = [], recentStartLetters = [], recentEndLetters = [], recentDigitPositions = [], specifiedDigitSlots = null) {
    if (!previousGroup || group.join('') !== previousGroup || group.length === 0) {
        return group
    }

    const hasDigits = profile.pool.some(c => /[0-9]/.test(c))
    const hasLetters = profile.pool.some(c => /[a-z]/i.test(c))
    const isMixed = hasDigits && hasLetters

    let targetDigitSlots = null
    if (specifiedDigitSlots && Array.isArray(specifiedDigitSlots) && specifiedDigitSlots.length > 0) {
        const validSlots = Array.from(
            new Set(specifiedDigitSlots.filter(s => typeof s === 'number' && s >= 0 && s < group.length))
        )
        if (validSlots.length > 0) {
            if (maxDigitsPerGroup !== null && maxDigitsPerGroup !== undefined && validSlots.length > maxDigitsPerGroup) {
                const actualSlots = validSlots.filter(s => /[0-9]/.test(group[s]))
                targetDigitSlots = new Set(
                    (actualSlots.length > 0 ? actualSlots : validSlots).slice(0, maxDigitsPerGroup)
                )
            } else {
                targetDigitSlots = new Set(validSlots)
            }
        }
    }

    const repaired = [...group]
    for (let index = repaired.length - 1; index >= 0; index--) {
        const current = repaired[index]
        counts.set(current, (counts.get(current) || 0) + 1)

        const prefix = repaired.slice(0, index)
        const suffix = repaired.slice(index + 1)
        const otherDigits = prefix.filter(c => /[0-9]/.test(c)).length + suffix.filter(c => /[0-9]/.test(c)).length
        const previousChar = prefix[prefix.length - 1] || ''
        const candidates = listCandidates(counts, previousChar, profile.allowAdjacentDuplicate, otherDigits, maxDigitsPerGroup, isMixed, index, repaired.length, minDigitsPerGroup, targetDigitSlots)
            .filter(candidate => candidate !== current)
        if (candidates.length > 0) {
            const scoredCandidates = candidates.map(candidate => ({
                char: candidate,
                score: scoreCandidate({
                    profile,
                    candidate,
                    counts,
                    remainingTotal: sumRemaining(counts),
                    groupChars: prefix,
                    previousGroup,
                    position: index,
                    charsPerGroup: repaired.length,
                    recentDigits,
                    recentStartLetters,
                    recentEndLetters,
                    recentDigitPositions,
                }),
            }))

            const picked = pickCandidate(scoredCandidates, profile.temperature, random)
            repaired[index] = picked
            counts.set(picked, Math.max(0, (counts.get(picked) || 0) - 1))
            return repaired
        }

        counts.set(current, Math.max(0, (counts.get(current) || 0) - 1))
    }

    return repaired
}

// ITU RR Art 19.68 Forbidden Suffixes (Q-codes QRA-QUZ & Distress signals SOS, XXX, TTT)
const FORBIDDEN_SUFFIXES = new Set([
    'SOS', 'XXX', 'TTT',
    'QRA', 'QRB', 'QRC', 'QRD', 'QRE', 'QRF', 'QRG', 'QRH', 'QRI', 'QRJ', 'QRK', 'QRL', 'QRM', 'QRN', 'QRO', 'QRP', 'QRQ', 'QRR', 'QRS', 'QRT', 'QRU', 'QRV', 'QRW', 'QRX', 'QRY', 'QRZ',
    'QSA', 'QSB', 'QSC', 'QSD', 'QSE', 'QSF', 'QSG', 'QSH', 'QSI', 'QSJ', 'QSK', 'QSL', 'QSM', 'QSN', 'QSO', 'QSP', 'QSQ', 'QSR', 'QSS', 'QST', 'QSU', 'QSV', 'QSW', 'QSX', 'QSY', 'QSZ',
    'QTA', 'QTB', 'QTC', 'QTD', 'QTE', 'QTF', 'QTG', 'QTH', 'QTI', 'QTJ', 'QTK', 'QTL', 'QTM', 'QTN', 'QTO', 'QTP', 'QTQ', 'QTR', 'QTS', 'QTT', 'QTU', 'QTV', 'QTW', 'QTX', 'QTY', 'QTZ',
    'QUA', 'QUB', 'QUC', 'QUD', 'QUE', 'QUF', 'QUG', 'QUH', 'QUI', 'QUJ', 'QUK', 'QUL', 'QUM', 'QUN', 'QUO', 'QUP', 'QUQ', 'QUR', 'QUS', 'QUT', 'QUU', 'QUV', 'QUW', 'QUX', 'QUY', 'QUZ'
])

const CALLSIGN_PREFIX_WEIGHTED = [
    // China (CRAC Allocations) ~35%
    { prefix: 'BG', weight: 12, needDigit: true },
    { prefix: 'BH', weight: 10, needDigit: true },
    { prefix: 'BD', weight: 5,  needDigit: true },
    { prefix: 'BA', weight: 3,  needDigit: true },
    { prefix: 'BY', weight: 3,  needDigit: true },
    { prefix: 'BI', weight: 1,  needDigit: true },
    { prefix: 'VR2', weight: 2, needDigit: false },
    { prefix: 'XX9', weight: 1, needDigit: false },

    // USA (FCC Part 97 Allocations) ~25%
    { prefix: 'W', weight: 5,  needDigit: true },
    { prefix: 'K', weight: 5,  needDigit: true },
    { prefix: 'N', weight: 4,  needDigit: true },
    { prefix: 'AA', weight: 1, needDigit: true },
    { prefix: 'AB', weight: 1, needDigit: true },
    { prefix: 'AC', weight: 1, needDigit: true },
    { prefix: 'AD', weight: 1, needDigit: true },
    { prefix: 'AF', weight: 1, needDigit: true },
    { prefix: 'AG', weight: 1, needDigit: true },
    { prefix: 'WA', weight: 2, needDigit: true },
    { prefix: 'WB', weight: 2, needDigit: true },
    { prefix: 'KA', weight: 2, needDigit: true },
    { prefix: 'KB', weight: 2, needDigit: true },
    { prefix: 'KC', weight: 2, needDigit: true },
    { prefix: 'KD', weight: 2, needDigit: true },
    { prefix: 'KE', weight: 1, needDigit: true },
    { prefix: 'KF', weight: 1, needDigit: true },
    { prefix: 'KG', weight: 1, needDigit: true },
    { prefix: 'KI', weight: 1, needDigit: true },
    { prefix: 'KJ', weight: 1, needDigit: true },
    { prefix: 'KK', weight: 1, needDigit: true },
    { prefix: 'KL', weight: 1, needDigit: true },
    { prefix: 'KM', weight: 1, needDigit: true },
    { prefix: 'KN', weight: 1, needDigit: true },
    { prefix: 'KO', weight: 1, needDigit: true },
    { prefix: 'KP', weight: 1, needDigit: true },
    { prefix: 'KQ', weight: 1, needDigit: true },
    { prefix: 'KR', weight: 1, needDigit: true },
    { prefix: 'KS', weight: 1, needDigit: true },
    { prefix: 'KT', weight: 1, needDigit: true },
    { prefix: 'KU', weight: 1, needDigit: true },
    { prefix: 'KV', weight: 1, needDigit: true },
    { prefix: 'KW', weight: 1, needDigit: true },
    { prefix: 'KX', weight: 1, needDigit: true },
    { prefix: 'KY', weight: 1, needDigit: true },
    { prefix: 'KZ', weight: 1, needDigit: true },

    // Japan (JARL Allocations) ~15%
    { prefix: 'JA', weight: 4, needDigit: true },
    { prefix: 'JH', weight: 2, needDigit: true },
    { prefix: 'JR', weight: 2, needDigit: true },
    { prefix: 'JE', weight: 1, needDigit: true },
    { prefix: 'JF', weight: 1, needDigit: true },
    { prefix: 'JG', weight: 1, needDigit: true },
    { prefix: 'JI', weight: 1, needDigit: true },
    { prefix: 'JJ', weight: 1, needDigit: true },
    { prefix: 'JK', weight: 1, needDigit: true },
    { prefix: 'JL', weight: 1, needDigit: true },
    { prefix: 'JM', weight: 1, needDigit: true },
    { prefix: 'JN', weight: 1, needDigit: true },
    { prefix: 'JO', weight: 1, needDigit: true },
    { prefix: 'JP', weight: 1, needDigit: true },
    { prefix: 'JQ', weight: 1, needDigit: true },
    { prefix: 'JS', weight: 1, needDigit: true },
    { prefix: '7K', weight: 1, needDigit: true },
    { prefix: '7L', weight: 1, needDigit: true },
    { prefix: '7M', weight: 1, needDigit: true },
    { prefix: '7N', weight: 1, needDigit: true },

    // Europe & Global DX ~25%
    { prefix: 'DL', weight: 3, needDigit: true },
    { prefix: 'DK', weight: 2, needDigit: true },
    { prefix: 'DF', weight: 2, needDigit: true },
    { prefix: 'DG', weight: 1, needDigit: true },
    { prefix: 'DH', weight: 1, needDigit: true },
    { prefix: 'DO', weight: 1, needDigit: true },
    { prefix: 'G',  weight: 3, needDigit: true },
    { prefix: 'M',  weight: 2, needDigit: true },
    { prefix: '2E', weight: 1, needDigit: true },
    { prefix: 'F',  weight: 2, needDigit: true },
    { prefix: 'I',  weight: 2, needDigit: true },
    { prefix: 'IK', weight: 1, needDigit: true },
    { prefix: 'IZ', weight: 1, needDigit: true },
    { prefix: 'EA', weight: 2, needDigit: true },
    { prefix: 'EB', weight: 1, needDigit: true },
    { prefix: 'OH', weight: 1, needDigit: true },
    { prefix: 'SM', weight: 1, needDigit: true },
    { prefix: 'SP', weight: 1, needDigit: true },
    { prefix: 'OK', weight: 1, needDigit: true },
    { prefix: 'OM', weight: 1, needDigit: true },
    { prefix: 'HA', weight: 1, needDigit: true },
    { prefix: 'YO', weight: 1, needDigit: true },
    { prefix: 'LZ', weight: 1, needDigit: true },
    { prefix: 'SV', weight: 1, needDigit: true },
    { prefix: 'OE', weight: 1, needDigit: true },
    { prefix: 'S5', weight: 1, needDigit: true },
    { prefix: '9A', weight: 1, needDigit: true },
    { prefix: 'HB9', weight: 1, needDigit: false },
    { prefix: '4X', weight: 1, needDigit: true },
    { prefix: '4Z', weight: 1, needDigit: true },
    { prefix: '9V1', weight: 1, needDigit: false },
    { prefix: '9M2', weight: 1, needDigit: false },
    { prefix: 'VK', weight: 2, needDigit: true },
    { prefix: 'ZL', weight: 1, needDigit: true },
    { prefix: 'PY', weight: 2, needDigit: true },
    { prefix: 'LU', weight: 1, needDigit: true },
    { prefix: 'VE', weight: 2, needDigit: true },
    { prefix: 'VA', weight: 1, needDigit: true },
    { prefix: 'RA', weight: 2, needDigit: true },
    { prefix: 'RU', weight: 2, needDigit: true },
    { prefix: 'RX', weight: 2, needDigit: true },
    { prefix: 'UA', weight: 2, needDigit: true },
]

const TOTAL_PREFIX_WEIGHT = CALLSIGN_PREFIX_WEIGHTED.reduce((sum, item) => sum + item.weight, 0)

const PORTABLE_SUFFIX_POOL = [
    '/1', '/2', '/3', '/4', '/5', '/6', '/7', '/8', '/9', '/0',
    '/P', '/P', '/P', '/M', '/M', '/QRP', '/MM', '/AM'
]

function generateValidSuffix(suffixLen, random = Math.random) {
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
    for (let attempt = 0; attempt < 30; attempt++) {
        let suf = ''
        for (let i = 0; i < suffixLen; i++) {
            suf += letters[Math.floor(random() * letters.length)]
        }
        if (!FORBIDDEN_SUFFIXES.has(suf)) {
            return suf
        }
    }
    return 'ABC'
}

export function generateSingleCallsign(includeSuffix = false, random = Math.random) {
    let r = random() * TOTAL_PREFIX_WEIGHT
    let item = CALLSIGN_PREFIX_WEIGHTED[0]
    for (const p of CALLSIGN_PREFIX_WEIGHTED) {
        if (r < p.weight) {
            item = p
            break
        }
        r -= p.weight
    }

    const prefix = item.prefix
    let digitStr = ''

    if (item.needDigit && !/[0-9]$/.test(prefix)) {
        if (prefix.startsWith('B')) {
            digitStr = random() < 0.95 ? String(1 + Math.floor(random() * 9)) : '0'
        } else {
            digitStr = String(Math.floor(random() * 10))
        }
    }

    const roll = random()
    const suffixLen = roll < 0.65 ? 3 : (roll < 0.90 ? 2 : 1)
    const suffix = generateValidSuffix(suffixLen, random)

    let callsign = `${prefix}${digitStr}${suffix}`

    if (includeSuffix && random() < 0.20) {
        const pSuffix = PORTABLE_SUFFIX_POOL[Math.floor(random() * PORTABLE_SUFFIX_POOL.length)]
        callsign += pSuffix
    }

    return callsign
}

export function generateCallsignsContent(config = {}, options = {}) {
    const { groupCount = 100, includeCallsignSuffix = false } = config;
    const random = options.random || Math.random;
    const groups = [];
    const allChars = [];

    // History trackers for anti-clustering & dispersion
    const recentPrefixes = [];
    let lastDigit = null;
    let lastSuffixInitial = '';
    let lastCallsign = '';

    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

    for (let i = 0; i < groupCount; i++) {
        let callsign = '';
        let chosenPrefixItem = null;
        let chosenDigit = '';
        let chosenSuffix = '';

        // Attempt generation with anti-clustering filter
        for (let attempt = 0; attempt < 50; attempt++) {
            // 1. Pick a prefix with anti-repeat weighting (强力抑制连续出现相同国家/前缀)
            let totalWeight = 0;
            const weightedCandidates = CALLSIGN_PREFIX_WEIGHTED.map(p => {
                let w = p.weight;
                if (recentPrefixes.slice(-2).includes(p.prefix)) {
                    w *= 0.05; // 最近2个呼号用过的前缀降低95%权重
                } else if (recentPrefixes.slice(-4).includes(p.prefix)) {
                    w *= 0.3;  // 最近4个呼号用过的前缀降低70%权重
                }
                totalWeight += w;
                return { item: p, weight: w };
            });

            let r = random() * totalWeight;
            chosenPrefixItem = weightedCandidates[0].item;
            for (const cand of weightedCandidates) {
                if (r < cand.weight) {
                    chosenPrefixItem = cand.item;
                    break;
                }
                r -= cand.weight;
            }

            const prefix = chosenPrefixItem.prefix;

            // 2. Pick a zone digit with anti-repeating lastDigit (避免连续呼号同分区号)
            if (chosenPrefixItem.needDigit && !/[0-9]$/.test(prefix)) {
                const possibleDigits = prefix.startsWith('B')
                    ? ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']
                    : ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
                
                const filteredDigits = possibleDigits.filter(d => d !== lastDigit);
                chosenDigit = (filteredDigits.length > 0)
                    ? filteredDigits[Math.floor(random() * filteredDigits.length)]
                    : possibleDigits[Math.floor(random() * possibleDigits.length)];
            } else {
                chosenDigit = '';
            }

            // 3. Generate a distinct, valid suffix (后缀字母去重复、长度多样化)
            const roll = random();
            const suffixLen = roll < 0.60 ? 3 : (roll < 0.90 ? 2 : 1);
            
            let suf = '';
            for (let sIdx = 0; sIdx < suffixLen; sIdx++) {
                const prevChar = suf[suf.length - 1] || '';
                let candLetters = letters.filter(c => c !== prevChar);
                if (sIdx === 0 && lastSuffixInitial) {
                    candLetters = candLetters.filter(c => c !== lastSuffixInitial);
                }
                if (candLetters.length === 0) candLetters = letters;
                suf += candLetters[Math.floor(random() * candLetters.length)];
            }

            if (FORBIDDEN_SUFFIXES.has(suf)) continue;

            chosenSuffix = suf;
            callsign = `${prefix}${chosenDigit}${chosenSuffix}`;

            if (includeCallsignSuffix && random() < 0.20) {
                const pSuffix = PORTABLE_SUFFIX_POOL[Math.floor(random() * PORTABLE_SUFFIX_POOL.length)];
                callsign += pSuffix;
            }

            if (callsign !== lastCallsign) {
                break;
            }
        }

        // Update tracking history
        recentPrefixes.push(chosenPrefixItem.prefix);
        if (recentPrefixes.length > 6) recentPrefixes.shift();
        lastDigit = chosenDigit;
        lastSuffixInitial = chosenSuffix[0] || '';
        const finalCallsign = callsign.toLowerCase();
        lastCallsign = finalCallsign;

        const chars = finalCallsign.split('');
        groups.push(chars);
        allChars.push(...chars);
    }

    return {
        groups,
        allChars,
        totalChars: allChars.length
    };
}

/**
 * Generate book-style Morse practice groups.
 */
export function generateStructuredRandomContent(config, options = {}) {
    const { mode = GENERATOR_MODE.NUMBERS, groupCount = 100 } = config
    if (!isStructuredRandomMode(mode)) return null

    if (mode === GENERATOR_MODE.CALLSIGNS) {
        return generateCallsignsContent(config, options);
    }

    const profile = getProfile(mode, config)
    if (!profile) return null

    const random = options.random || Math.random
    const charsPerGroup = Number(config.charsPerGroup) || getStructuredGroupLength(mode, profile.charsPerGroup)

    const hasDigits = profile.pool.some(c => /[0-9]/.test(c))
    const hasLetters = profile.pool.some(c => /[a-z]/i.test(c))
    const isMixed = hasDigits && hasLetters

    let maxDigitsPerGroup = null
    let minDigitsPerGroup = 0
    if (config.maxDigitsPerGroup !== undefined && config.maxDigitsPerGroup !== null) {
        maxDigitsPerGroup = Math.max(1, Math.min(Math.max(1, charsPerGroup - 2), Number(config.maxDigitsPerGroup)))
        minDigitsPerGroup = isMixed && charsPerGroup >= 3 ? 1 : 0
    } else if (mode === GENERATOR_MODE.MIXED || isMixed) {
        maxDigitsPerGroup = 1
        minDigitsPerGroup = charsPerGroup >= 3 ? 1 : 0
    }

    const specifiedDigitSlots = Array.isArray(config.digitSlots) ? config.digitSlots : null
    const validSpecifiedSlots = specifiedDigitSlots
        ? Array.from(new Set(specifiedDigitSlots.filter(s => typeof s === 'number' && s >= 0 && s < charsPerGroup)))
        : []

    let plannedDigitsPerGroup = minDigitsPerGroup
    if (isMixed && charsPerGroup >= 2 && minDigitsPerGroup > 0) {
        if (validSpecifiedSlots.length > 0) {
            plannedDigitsPerGroup = (maxDigitsPerGroup !== null && maxDigitsPerGroup !== undefined)
                ? Math.min(validSpecifiedSlots.length, maxDigitsPerGroup)
                : validSpecifiedSlots.length
        } else if (charsPerGroup >= 3 && maxDigitsPerGroup > 1) {
            plannedDigitsPerGroup = Math.min(maxDigitsPerGroup, Math.max(1, charsPerGroup - 2))
        }
    }

    const totalChars = Math.max(0, groupCount) * charsPerGroup
    const maxAllowedDigits = (maxDigitsPerGroup !== null) ? groupCount * maxDigitsPerGroup : Infinity
    const minRequiredDigits = (minDigitsPerGroup > 0) ? groupCount * Math.max(minDigitsPerGroup, plannedDigitsPerGroup) : 0
    const counts = buildQuotaCounts(profile.pool, totalChars, buildWeights(profile, config), random, maxAllowedDigits, minRequiredDigits)
    const groups = []
    const allChars = []
    let previousGroup = ''

    const recentDigits = []
    const recentStartLetters = []
    const recentEndLetters = []
    const recentDigitPositions = []

    for (let i = 0; i < groupCount; i++) {
        const group = buildGroup({
            profile,
            counts,
            charsPerGroup,
            previousGroup,
            random,
            maxDigitsPerGroup,
            minDigitsPerGroup,
            specifiedDigitSlots,
            recentDigits,
            recentStartLetters,
            recentEndLetters,
            recentDigitPositions,
        })
        const repaired = repairRepeatedGroup(
            group,
            previousGroup,
            counts,
            profile,
            random,
            maxDigitsPerGroup,
            minDigitsPerGroup,
            recentDigits,
            recentStartLetters,
            recentEndLetters,
            recentDigitPositions,
            specifiedDigitSlots
        )
        groups.push(repaired)
        allChars.push(...repaired)
        previousGroup = repaired.join('')

        // 更新滑动历史窗口
        const groupDigits = repaired.filter(c => /[0-9]/.test(c))
        if (groupDigits.length > 0) {
            recentDigits.push(...groupDigits)
            if (recentDigits.length > 8) recentDigits.splice(0, recentDigits.length - 8)
        }
        repaired.forEach((c, idx) => {
            if (/[0-9]/.test(c)) {
                recentDigitPositions.push(idx)
                if (recentDigitPositions.length > 4) recentDigitPositions.shift()
            }
        })
        if (repaired.length > 0) {
            recentStartLetters.push(repaired[0])
            if (recentStartLetters.length > 4) recentStartLetters.shift()
            recentEndLetters.push(repaired[repaired.length - 1])
            if (recentEndLetters.length > 4) recentEndLetters.shift()
        }
    }

    return {
        groups,
        allChars,
        totalChars: allChars.length,
    }
}

export function generatePracticeText(modeOrConfig) {
  let config = {};
  if (typeof modeOrConfig === 'string') {
    config = { mode: modeOrConfig, groupCount: 100 };
  } else if (modeOrConfig && typeof modeOrConfig === 'object') {
    config = { ...modeOrConfig, groupCount: modeOrConfig.groupCount || 100 };
  } else {
    config = { mode: GENERATOR_MODE.NUMBERS, groupCount: 100 };
  }
  const result = generateStructuredRandomContent(config);
  if (!result || !result.groups) return '';
  const text = result.groups.map(g => g.join('')).join(' ');
  return `=== ${text} iii`;
}
