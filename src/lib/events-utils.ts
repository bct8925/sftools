// Events Tab Utility Functions
// Pure functions extracted for testability

export interface PlatformEventCustom {
    QualifiedApiName: string;
    Label?: string;
    DeveloperName: string;
}

export interface PlatformEventStandard {
    name: string;
    label: string;
}

export interface PushTopic {
    Name: string;
}

export interface SystemTopic {
    channel: string;
    label: string;
}

export interface ChannelOption {
    value: string;
    label: string;
}

export interface ChannelGroup {
    label: string;
    options: ChannelOption[];
}

/**
 * Builds grouped channel options for select dropdowns
 * @param platformEvents - Custom platform events
 * @param standardEvents - Standard platform events
 * @param pushTopics - PushTopic channels
 * @param systemTopics - System topic channels
 * @returns Grouped channel data with optgroup labels and options
 */
export function buildChannelOptions(
    platformEvents: PlatformEventCustom[] = [],
    standardEvents: PlatformEventStandard[] = [],
    pushTopics: PushTopic[] = [],
    systemTopics: SystemTopic[] = []
): ChannelGroup[] {
    const groups: ChannelGroup[] = [];

    // Platform Events (gRPC) - Custom
    if (platformEvents.length > 0) {
        const options = platformEvents.map(evt => ({
            value: `/event/${evt.QualifiedApiName}`,
            label: evt.Label || evt.DeveloperName,
        }));
        groups.push({
            label: 'Platform Events - Custom',
            options,
        });
    }

    // Platform Events (gRPC) - Standard
    if (standardEvents.length > 0) {
        const options = standardEvents.map(evt => ({
            value: `/event/${evt.name}`,
            label: evt.label,
        }));
        groups.push({
            label: 'Platform Events - Standard',
            options,
        });
    }

    // PushTopics (CometD)
    if (pushTopics.length > 0) {
        const options = pushTopics.map(topic => ({
            value: `/topic/${topic.Name}`,
            label: topic.Name,
        }));
        groups.push({
            label: 'PushTopics',
            options,
        });
    }

    // System Topics (CometD)
    if (systemTopics.length > 0) {
        const options = systemTopics.map(topic => ({
            value: topic.channel,
            label: topic.label,
        }));
        groups.push({
            label: 'System Topics',
            options,
        });
    }

    return groups;
}
