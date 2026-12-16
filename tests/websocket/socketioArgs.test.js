import { parseSocketIoAuth, toSocketIoArgs } from '../../src/modules/websocket/websocketSend.js';

describe('toSocketIoArgs', () => {
    test('a JSON array is spread into the arguments', () => {
        expect(toSocketIoArgs('[1, {"a": true}, "x"]', 'json')).toEqual([1, { a: true }, 'x']);
    });

    test('any other JSON value is a single argument', () => {
        expect(toSocketIoArgs('{"room":"lobby"}', 'json')).toEqual([{ room: 'lobby' }]);
        expect(toSocketIoArgs('42', 'json')).toEqual([42]);
        expect(toSocketIoArgs('null', 'json')).toEqual([null]);
    });

    test('a blank JSON body emits no arguments', () => {
        expect(toSocketIoArgs('  \n', 'json')).toEqual([]);
    });

    test('text mode sends the body as one string argument', () => {
        expect(toSocketIoArgs('hello [world]', 'text')).toEqual(['hello [world]']);
        expect(toSocketIoArgs('', 'text')).toEqual([]);
    });

    test('invalid JSON is refused with the parser message', () => {
        expect(() => toSocketIoArgs('{oops', 'json')).toThrow(/valid JSON/);
    });
});

describe('parseSocketIoAuth', () => {
    test('blank auth means none, JSON is parsed, invalid JSON is refused', () => {
        expect(parseSocketIoAuth('  ')).toBeNull();
        expect(parseSocketIoAuth('{"token":"t"}')).toEqual({ token: 't' });
        expect(() => parseSocketIoAuth('token')).toThrow(/Socket\.IO auth must be valid JSON/);
    });
});
