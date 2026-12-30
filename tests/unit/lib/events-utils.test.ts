/**
 * Tests for src/lib/events-utils.js
 *
 * Test IDs:
 * - E-U-001: buildChannelOptions() - Creates grouped optgroups
 */

import { describe, it, expect } from 'vitest';
import { buildChannelOptions } from '../../../src/lib/events-utils.js';

describe('events-utils', () => {
    describe('buildChannelOptions', () => {
        it('E-U-001: creates grouped optgroups for all channel types', () => {
            const platformEvents = [
                { QualifiedApiName: 'Order_Event__e', Label: 'Order Event' },
                { QualifiedApiName: 'Shipping_Event__e', DeveloperName: 'Shipping_Event' },
            ];
            const standardEvents = [{ name: 'AccountChangeEvent', label: 'Account Change Event' }];
            const pushTopics = [{ Name: 'InvoiceUpdates' }, { Name: 'OrderChanges' }];
            const systemTopics = [{ channel: '/systemTopic/Logging', label: 'Logging' }];

            const groups = buildChannelOptions(
                platformEvents,
                standardEvents,
                pushTopics,
                systemTopics
            );

            expect(groups).toHaveLength(4);

            // Platform Events - Custom
            expect(groups[0].label).toBe('Platform Events - Custom');
            expect(groups[0].options).toHaveLength(2);
            expect(groups[0].options[0]).toEqual({
                value: '/event/Order_Event__e',
                label: 'Order Event',
            });
            expect(groups[0].options[1]).toEqual({
                value: '/event/Shipping_Event__e',
                label: 'Shipping_Event',
            });

            // Platform Events - Standard
            expect(groups[1].label).toBe('Platform Events - Standard');
            expect(groups[1].options).toHaveLength(1);
            expect(groups[1].options[0]).toEqual({
                value: '/event/AccountChangeEvent',
                label: 'Account Change Event',
            });

            // PushTopics
            expect(groups[2].label).toBe('PushTopics');
            expect(groups[2].options).toHaveLength(2);
            expect(groups[2].options[0]).toEqual({
                value: '/topic/InvoiceUpdates',
                label: 'InvoiceUpdates',
            });

            // System Topics
            expect(groups[3].label).toBe('System Topics');
            expect(groups[3].options).toHaveLength(1);
            expect(groups[3].options[0]).toEqual({
                value: '/systemTopic/Logging',
                label: 'Logging',
            });
        });

        it('E-U-001: handles empty arrays', () => {
            const groups = buildChannelOptions([], [], [], []);

            expect(groups).toHaveLength(0);
        });

        it('E-U-001: omits groups with no channels', () => {
            const platformEvents = [{ QualifiedApiName: 'Order_Event__e', Label: 'Order Event' }];

            const groups = buildChannelOptions(platformEvents, [], [], []);

            expect(groups).toHaveLength(1);
            expect(groups[0].label).toBe('Platform Events - Custom');
        });

        it('E-U-001: uses DeveloperName when Label is missing', () => {
            const platformEvents = [
                { QualifiedApiName: 'Test_Event__e', DeveloperName: 'Test_Event' },
            ];

            const groups = buildChannelOptions(platformEvents, [], [], []);

            expect(groups[0].options[0].label).toBe('Test_Event');
        });

        it('E-U-001: handles default parameter values', () => {
            const groups = buildChannelOptions();

            expect(groups).toHaveLength(0);
        });
    });
});
