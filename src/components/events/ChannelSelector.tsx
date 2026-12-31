import { useMemo } from 'react';
import { buildChannelOptions, type ChannelGroup } from '../../lib/events-utils';

interface ChannelSelectorProps {
    platformEvents: Array<{ QualifiedApiName: string; Label?: string; DeveloperName: string }>;
    standardEvents: Array<{ name: string; label: string }>;
    pushTopics: Array<{ Name: string }>;
    systemTopics: Array<{ channel: string; label: string }>;
    value: string;
    onChange: (value: string) => void;
    disabled?: boolean;
    /** Show only platform events (for publishing) */
    publishOnly?: boolean;
    className?: string;
    'data-testid'?: string;
}

export function ChannelSelector({
    platformEvents,
    standardEvents,
    pushTopics,
    systemTopics,
    value,
    onChange,
    disabled = false,
    publishOnly = false,
    className,
    'data-testid': dataTestId,
}: ChannelSelectorProps) {
    const channelGroups = useMemo(() => {
        if (publishOnly) {
            const groups: ChannelGroup[] = [];
            if (platformEvents.length > 0) {
                groups.push({
                    label: 'Custom Events',
                    options: platformEvents.map(evt => ({
                        value: evt.QualifiedApiName,
                        label: evt.Label || evt.DeveloperName,
                    })),
                });
            }
            return groups;
        }

        return buildChannelOptions(platformEvents, standardEvents, pushTopics, systemTopics);
    }, [platformEvents, standardEvents, pushTopics, systemTopics, publishOnly]);

    return (
        <select
            className={`select${className ? ` ${className}` : ''}`}
            value={value}
            onChange={e => onChange(e.target.value)}
            disabled={disabled}
            data-testid={dataTestId}
        >
            <option value="">
                {channelGroups.length === 0
                    ? 'Loading channels...'
                    : publishOnly
                      ? 'Select an event type...'
                      : 'Select a channel...'}
            </option>
            {channelGroups.map(group => (
                <optgroup key={group.label} label={group.label}>
                    {group.options.map(option => (
                        <option key={option.value} value={option.value}>
                            {option.label}
                        </option>
                    ))}
                </optgroup>
            ))}
        </select>
    );
}
