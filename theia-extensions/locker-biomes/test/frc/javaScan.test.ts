// SPDX-License-Identifier: MIT

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { javadocSummary, javadocText } from '../../src/node/frc/javadoc.js';
import { JavaType, scanJavaSource } from '../../src/node/frc/javaScan.js';

const ARM = `// Copyright header with a brace { that must be ignored.
package org.wpilib.demo;

import org.wpilib.demo.base.Mechanism;
import java.util.*;
import static java.lang.Math.abs;

/**
 * Moves an arm. Second sentence.
 *
 * <p>More detail with {@link Mechanism#stop()} and &lt;angles&gt;.
 */
@SuppressWarnings({"unused", "PMD"})
public class Arm extends Mechanism implements AutoCloseable, Comparable<Arm> {
  /** Default speed. */
  public static final double kDefaultSpeed = 0.5;

  public static final String BRACES = "{ not a block } // not a comment";
  public static final char QUOTE = '"';
  private double m_angle; // private: not API
  double packagePrivate;

  /** Lookup table. */
  protected static final int[] TABLE = {1, 2, 3};

  public static final Runnable NOOP = () -> {
    int ignored = 1;
  };

  /**
   * Creates an arm.
   *
   * @param channel the PWM channel
   */
  public Arm(int channel) {
    this(channel, "arm");
  }

  private Arm(int channel, String name) {
    if (channel < 0) { throw new IllegalArgumentException("bad { channel"); }
  }

  /**
   * Moves to an angle.
   *
   * @param degrees the target angle
   * @return true when it got there
   * @throws IllegalStateException if not zeroed
   */
  public boolean moveTo(double degrees) {
    Runnable later = new Runnable() {
      @Override
      public void run() {}
    };
    return true;
  }

  /** Moves to an angle with a speed limit. */
  public boolean moveTo(
      double degrees,
      double maxSpeed) throws IllegalStateException {
    return true;
  }

  /**
   * Old way to move.
   *
   * @deprecated use {@link #moveTo(double)}
   */
  @Deprecated(since = "2027", forRemoval = true)
  public void set(double value) {}

  @Override
  public void close() {}

  public <T extends Comparable<T>> T pick(java.util.Map<String, T> options) {
    return null;
  }

  void hidden() {}

  /** Where the arm is. */
  public enum Position {
    /** Fully down. */
    STOWED(0),
    /** Fully up. */
    RAISED(90) {
      @Override
      public String toString() { return "up"; }
    };

    /** Angle in degrees. */
    public final int degrees;

    Position(int degrees) {
      this.degrees = degrees;
    }
  }

  private static class Secret {
    public void notApi() {}
  }

  /** Tuning values. */
  public record Gains(double kp, java.util.List<String> names) {}

  /** Something that can be zeroed. */
  public interface Zeroable {
    /** Zeroes it. */
    void zero();

    default boolean isZeroed() {
      return false;
    }

    int LIMIT = 3;
  }
}
`;

function typeAt(types: JavaType[], path: string): JavaType {
    const type = types.find(candidate => candidate.path === path);
    assert.ok(type, `type ${path} not found`);
    return type;
}

test('reads the package, imports and type header', () => {
    const file = scanJavaSource(ARM);
    assert.equal(file.packageName, 'org.wpilib.demo');
    assert.deepEqual(file.imports, ['org.wpilib.demo.base.Mechanism', 'java.util.*']);
    const arm = typeAt(file.types, 'Arm');
    assert.equal(arm.kind, 'class');
    assert.equal(arm.signature, 'public class Arm extends Mechanism implements AutoCloseable, Comparable<Arm>');
    assert.deepEqual(arm.supertypes, ['Mechanism', 'AutoCloseable', 'Comparable']);
    assert.equal(arm.isPublicApi, true);
    assert.equal(javadocSummary(arm.javadoc), 'Moves an arm.');
});

test('lists public and protected members only, with clean signatures', () => {
    const arm = typeAt(scanJavaSource(ARM).types, 'Arm');
    assert.deepEqual(arm.members.map(member => `${member.kind} ${member.signature}`), [
        'field public static final double kDefaultSpeed = 0.5',
        'field public static final String BRACES = "{ not a block } // not a comment"',
        'field public static final char QUOTE = \'"\'',
        'field protected static final int[] TABLE = ...',
        'field public static final Runnable NOOP = ...',
        'constructor public Arm(int channel)',
        'method public boolean moveTo(double degrees)',
        'method public boolean moveTo(double degrees, double maxSpeed) throws IllegalStateException',
        'method public void set(double value)',
        'method public void close()',
        'method public <T extends Comparable<T>> T pick(java.util.Map<String, T> options)',
        'type public enum Position',
        'type public record Gains(double kp, java.util.List<String> names)',
        'type public interface Zeroable'
    ]);
});

test('attaches Javadoc and the deprecated flag to the right member', () => {
    const arm = typeAt(scanJavaSource(ARM).types, 'Arm');
    const [first, second] = arm.members.filter(member => member.name === 'moveTo');
    assert.equal(javadocText(first.javadoc), 'Moves to an angle.\n@param degrees the target angle\n@return true when it got there\n@throws IllegalStateException if not zeroed');
    assert.equal(javadocText(second.javadoc), 'Moves to an angle with a speed limit.');
    const set = arm.members.find(member => member.name === 'set');
    assert.equal(set?.deprecated, true);
    assert.equal(javadocText(set?.javadoc), 'Old way to move.\n@deprecated use moveTo(double)');
    // close() has no Javadoc of its own and must not inherit the one above it.
    assert.equal(arm.members.find(member => member.name === 'close')?.javadoc, undefined);
    assert.equal(first.deprecated, false);
});

test('reads nested enums, records and interfaces, and skips private types', () => {
    const { types } = scanJavaSource(ARM);
    assert.deepEqual(types.map(type => `${type.kind} ${type.path} ${type.isPublicApi}`), [
        'class Arm true', 'enum Arm.Position true', 'class Arm.Secret false', 'record Arm.Gains true', 'interface Arm.Zeroable true'
    ]);
    const position = typeAt(types, 'Arm.Position');
    assert.deepEqual(position.members.map(member => `${member.kind} ${member.name}`), ['constant STOWED', 'constant RAISED', 'field degrees']);
    assert.equal(javadocText(position.members[1].javadoc), 'Fully up.');
    assert.deepEqual(typeAt(types, 'Arm.Secret').members, []);
    assert.deepEqual(typeAt(types, 'Arm.Gains').members.map(member => `${member.kind} ${member.name}`), ['component kp', 'component names']);
    assert.deepEqual(typeAt(types, 'Arm.Zeroable').members.map(member => `${member.kind} ${member.signature}`), [
        'method void zero()', 'method default boolean isZeroed()', 'field int LIMIT = 3'
    ]);
});

test('handles interfaces with several parents, annotation types and odd input', () => {
    const file = scanJavaSource('package a;\npublic interface Drive<T> extends Sendable, AutoCloseable {\n  T get();\n}\n');
    assert.deepEqual(file.types[0].supertypes, ['Sendable', 'AutoCloseable']);
    assert.equal(file.types[0].members[0].signature, 'T get()');

    const annotation = scanJavaSource('package a;\n/** Marks it. */\npublic @interface Logged {\n  String name() default "";\n  String[] tags() default {};\n}\n');
    assert.equal(annotation.types[0].kind, 'annotation');
    assert.deepEqual(annotation.types[0].members.map(member => member.name), ['name', 'tags']);

    // Unbalanced or empty input must not throw or loop.
    assert.deepEqual(scanJavaSource('').types, []);
    assert.equal(scanJavaSource('public class Broken { public void a() { if (x) { ').types[0].name, 'Broken');
    assert.deepEqual(scanJavaSource('/* only a comment').types, []);
    assert.deepEqual(scanJavaSource('class X { String s = "unterminated;\n }').types.map(type => type.name), ['X']);
});

test('cleans Javadoc markup', () => {
    const raw = [
        '/**',
        ' * Sets the <b>gain</b>; see {@link PIDController#setP(double) setP} and {@code kP &gt; 0}.',
        ' *',
        ' * <p>Units:',
        ' * <ul>',
        ' *   <li>volts',
        ' *   <li>{@link Units#Meters}',
        ' * </ul>',
        ' *',
        ' * @param kp the gain,',
        ' *     wrapped over two lines',
        ' * @author nobody',
        ' * @return nothing',
        ' */'
    ].join('\n');
    assert.equal(javadocSummary(raw), 'Sets the gain; see setP and kP > 0.');
    assert.equal(javadocText(raw), 'Sets the gain; see setP and kP > 0.\nUnits:\n- volts\n- Units.Meters\n@param kp the gain, wrapped over two lines\n@return nothing');
    assert.equal(javadocText(undefined), '');
    assert.equal(javadocSummary('/** */'), '');
    assert.equal(javadocText(`/** ${'long '.repeat(400)} */`, 100).length, 100);
});
